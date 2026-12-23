import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockLookup = vi.fn();

vi.mock('../services/suggestionsService', () => ({
  suggestionsService: { lookupByKey: (...args: unknown[]) => mockLookup(...args) as unknown },
}));

import FollowUpKeyPanel from './FollowUpKeyPanel';

const failure = (status: number, detail: string) =>
  Object.assign(new Error('Request failed'), { isAxiosError: true, response: { status, data: { detail } } });

const lookUp = async () => {
  renderWithRouter(<FollowUpKeyPanel />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Follow-up key'), 'abcd-efgh-ijkl-mnop-qrst');
  await user.click(screen.getByRole('button', { name: 'Open submission' }));
};

describe('FollowUpKeyPanel', () => {
  beforeEach(() => {
    mockLookup.mockReset();
  });

  it('says no submission matches only when the server found none', async () => {
    mockLookup.mockRejectedValue(failure(404, 'Not found'));
    await lookUp();

    expect(await screen.findByRole('alert')).toHaveTextContent('No submission matches that key.');
  });

  it('does not blame the key when the lookup itself failed', async () => {
    mockLookup.mockRejectedValue(failure(429, 'Too many attempts. Try again later.'));
    await lookUp();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Too many attempts. Try again later.');
    expect(alert).not.toHaveTextContent('No submission matches');
  });
});
