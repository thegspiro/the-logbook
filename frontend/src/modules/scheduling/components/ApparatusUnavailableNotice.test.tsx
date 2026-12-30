import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApparatusUnavailableNotice } from './ApparatusUnavailableNotice';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

const unavailable = { status_name: 'Out of Service', since: '2026-12-28T15:00:00Z', reason: 'pump leak' };

describe('ApparatusUnavailableNotice', () => {
  it('names the rig, the status, the date and the reason', () => {
    render(<ApparatusUnavailableNotice unitLabel="Engine 1" unavailable={unavailable} />);

    expect(screen.getByRole('note')).toHaveTextContent(/^Engine 1 is Out of Service since Dec 28: pump leak$/);
  });

  it('leaves the reason off when the server withheld it', () => {
    render(<ApparatusUnavailableNotice unitLabel="Engine 1" unavailable={{ ...unavailable, reason: null }} />);

    expect(screen.getByRole('note')).toHaveTextContent(/^Engine 1 is Out of Service since Dec 28$/);
  });

  it('leaves the date off when there is none', () => {
    render(<ApparatusUnavailableNotice unitLabel="Engine 1" unavailable={{ ...unavailable, since: null }} />);

    expect(screen.getByRole('note')).toHaveTextContent(/^Engine 1 is Out of Service: pump leak$/);
  });

  it('dates the status in the department timezone, not in UTC', () => {
    render(
      <ApparatusUnavailableNotice
        unitLabel="Engine 1"
        unavailable={{ ...unavailable, since: '2026-12-29T02:00:00Z' }}
      />
    );

    expect(screen.getByRole('note')).toHaveTextContent('since Dec 28:');
  });

  it('gives the compact marker the whole sentence as its name and tooltip', () => {
    render(<ApparatusUnavailableNotice unitLabel="Engine 1" unavailable={unavailable} compact />);

    const marker = screen.getByRole('img', { name: 'Engine 1 is Out of Service since Dec 28: pump leak' });
    expect(marker).toHaveAttribute('title', 'Engine 1 is Out of Service since Dec 28: pump leak');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});
