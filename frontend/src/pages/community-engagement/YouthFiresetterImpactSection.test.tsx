import { describe, it, expect, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';
import { useAuthStore } from '../../stores/authStore';
import type { CurrentUser } from '../../types/auth';
import YouthFiresetterImpactSection from './YouthFiresetterImpactSection';
import { hasYouthFiresetterWork } from './youthFiresetterImpact';

const impact = {
  current: { referrals: 3, sessions: 7, closed: 1 },
  previous: { referrals: 1, sessions: 7, closed: 0 },
};

const original = useAuthStore.getState();

describe('YouthFiresetterImpactSection', () => {
  afterEach(() => useAuthStore.setState(original, true));

  it('shows the three counts with their change, and nothing about a child', () => {
    useAuthStore.setState({ user: { id: 'me' } as CurrentUser, checkPermission: () => false });
    renderWithRouter(<YouthFiresetterImpactSection impact={impact} against="last month" />);

    const section = screen.getByRole('region', { name: 'Juvenile firesetter intervention' });
    const terms = within(section)
      .getAllByRole('term')
      .map((t) => t.textContent);
    const values = within(section)
      .getAllByRole('definition')
      .map((d) => d.textContent);
    expect(terms).toEqual(['Children referred', 'Sessions held', 'Cases closed']);
    expect(values.map((v) => v?.split(' ')[0]?.replace(/\D.*/, ''))).toEqual(['3', '7', '1']);
    expect(within(section).getByText(/Counts only/)).toBeInTheDocument();
    expect(within(section).queryByRole('link')).not.toBeInTheDocument();
  });

  it('links to the cases only for someone who may open them', () => {
    useAuthStore.setState({
      user: { id: 'me' } as CurrentUser,
      checkPermission: (p: string) => p === 'youth_firesetter.manage',
    });
    renderWithRouter(<YouthFiresetterImpactSection impact={impact} against={null} />);

    expect(screen.getByRole('link', { name: 'Cases' })).toHaveAttribute('href', '/events/youth-firesetter');
  });

  it('is left out when neither period has any', () => {
    const zero = { referrals: 0, sessions: 0, closed: 0 };
    expect(hasYouthFiresetterWork({ current: zero, previous: zero })).toBe(false);
    expect(hasYouthFiresetterWork({ current: zero, previous: null })).toBe(false);
    expect(hasYouthFiresetterWork({ current: zero, previous: { ...zero, closed: 1 } })).toBe(true);
    expect(hasYouthFiresetterWork(null)).toBe(false);
  });
});
