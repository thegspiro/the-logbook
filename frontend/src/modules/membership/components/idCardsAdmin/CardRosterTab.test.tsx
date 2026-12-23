import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../../test/utils';

const mockList = vi.fn();
const mockBulk = vi.fn();
vi.mock('../../services/nfcCardService', () => ({
  nfcCardService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    bulkUpdateStatus: (...args: unknown[]) => mockBulk(...args) as unknown,
  },
}));
vi.mock('../../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import { CardRosterTab } from './CardRosterTab';

const card = (id: string, memberName: string) => ({
  id,
  organizationId: 'org-1',
  userId: `user-${id}`,
  uidPreview: `${id}00`,
  credentialType: 'uid',
  status: 'active',
  issuedAt: '2026-01-05T12:00:00Z',
  createdAt: '2026-01-05T12:00:00Z',
  updatedAt: '2026-01-05T12:00:00Z',
  memberName,
});

describe('CardRosterTab', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockList.mockResolvedValue({ items: [card('a', 'Dana Reyes'), card('b', 'Sam Ortiz')], total: 2 });
    mockBulk.mockReset();
    mockBulk.mockResolvedValue({ updated: [], failed: [] });
  });

  it('drops a selected card once a search hides it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CardRosterTab onShowTaps={vi.fn()} refreshToken={0} onChanged={vi.fn()} />);
    await user.click(await screen.findByRole('checkbox', { name: 'Select card ending a00' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search cards'), 'Sam');

    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
  });
});
