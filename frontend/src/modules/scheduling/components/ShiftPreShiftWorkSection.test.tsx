import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { useAuthStore } from '../../../stores/authStore';

const getShiftPreShiftWork = vi.fn();
const getPreShiftWorkAwaitingReview = vi.fn();
vi.mock('../services/api', () => ({
  schedulingService: {
    getShiftPreShiftWork: (...args: unknown[]) => getShiftPreShiftWork(...args) as unknown,
    getPreShiftWorkAwaitingReview: (...args: unknown[]) => getPreShiftWorkAwaitingReview(...args) as unknown,
  },
}));
vi.mock('./PreShiftWorkReviewList', () => ({ default: () => <p>review list</p> }));

import ShiftPreShiftWorkSection from './ShiftPreShiftWorkSection';
import PreShiftWorkQueueSection from '../../../pages/scheduling/admin/closeout/PreShiftWorkQueueSection';

const draw = (station: object | null) => {
  useAuthStore.setState({ user: { id: 'u1', permissions: ['scheduling.manage'], station } as never });
  render(
    <>
      <ShiftPreShiftWorkSection shiftId="s-1" />
      <PreShiftWorkQueueSection />
    </>
  );
};

describe('pre-shift time waiting for an officer', () => {
  beforeEach(() => {
    getShiftPreShiftWork.mockReset();
    getShiftPreShiftWork.mockResolvedValue([{ id: 'w1', status: 'pending' }]);
    getPreShiftWorkAwaitingReview.mockReset();
    getPreShiftWorkAwaitingReview.mockResolvedValue([{ id: 'w1', status: 'pending' }]);
  });
  afterEach(() => {
    useAuthStore.setState({ user: null });
  });

  it('is listed on the shift and in the close-out queue', async () => {
    draw(null);
    await waitFor(() => expect(screen.getAllByText('review list')).toHaveLength(2));
    expect(getShiftPreShiftWork).toHaveBeenCalledWith('s-1');
  });

  it('is neither asked for nor shown at a shared station', () => {
    draw({ id: 's1', name: 'Bay desk', areas: ['scheduling'] });
    expect(screen.queryByText('review list')).not.toBeInTheDocument();
    expect(getShiftPreShiftWork).not.toHaveBeenCalled();
    expect(getPreShiftWorkAwaitingReview).not.toHaveBeenCalled();
  });
});
