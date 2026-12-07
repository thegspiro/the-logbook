import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DashboardReadiness from './DashboardReadiness';
import type { ReadinessCert } from '../../utils/readiness';

const cert = (overrides: Partial<ReadinessCert> = {}): ReadinessCert => ({
  id: 'cert-1',
  course_name: 'EMT-B Recertification',
  expiration_date: '2026-09-05',
  is_expired: false,
  days_until_expiry: 400,
  ...overrides,
});

describe('DashboardReadiness', () => {
  it('renders nothing without certifications', () => {
    const { container } = render(<DashboardReadiness certs={[]} onOpen={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('states the verdict and its scope', () => {
    render(<DashboardReadiness certs={[cert({ days_until_expiry: 24 })]} onOpen={vi.fn()} />);

    expect(screen.getByText('Clear, with conditions')).toBeInTheDocument();
    expect(screen.getByText(/1 certification expiring within 60 days/)).toBeInTheDocument();
    // The scope note keeps a green line from reading as a full clearance.
    expect(screen.getByText(/Certifications only/)).toBeInTheDocument();
  });

  it('lists the seats the member can hold', () => {
    render(<DashboardReadiness certs={[cert()]} positions={['firefighter', 'driver']} onOpen={vi.fn()} />);

    const seats = screen.getByLabelText('Seats you can hold');
    expect(within(seats).getByText('Firefighter')).toBeInTheDocument();
    expect(within(seats).getByText('Driver/Operator')).toBeInTheDocument();
  });

  it("names a department's own seat readably when there is no label for it", () => {
    render(<DashboardReadiness certs={[cert()]} positions={['safety_officer']} onOpen={vi.fn()} />);

    expect(screen.getByText('safety officer')).toBeInTheDocument();
  });

  // The scope note names the inputs the verdict actually used. Claiming seats
  // while showing none would be the same overstatement the empty-cert guard
  // exists to prevent.
  it('only claims seats in the scope note when it is showing some', () => {
    const { rerender } = render(<DashboardReadiness certs={[cert()]} positions={[]} onOpen={vi.fn()} />);
    expect(screen.getByText(/Certifications only/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Seats you can hold')).not.toBeInTheDocument();

    rerender(<DashboardReadiness certs={[cert()]} positions={['firefighter']} onOpen={vi.fn()} />);
    expect(screen.getByText(/Certifications and seats/)).toBeInTheDocument();
  });

  it('opens the certification list when pressed', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<DashboardReadiness certs={[cert()]} onOpen={onOpen} />);

    await user.click(screen.getByRole('button'));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows a noninteractive verdict when there is no available destination', () => {
    render(<DashboardReadiness certs={[cert()]} />);

    expect(screen.getByText('Clear to respond')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  describe('physicals link', () => {
    const due = { total_requirements: 1, non_compliant_count: 0, expiring_soon_count: 1 };
    const fine = { total_requirements: 1, non_compliant_count: 0, expiring_soon_count: 0 };
    const renderCard = (screenings: typeof due, path?: string) =>
      render(
        <MemoryRouter>
          <DashboardReadiness certs={[cert()]} screenings={screenings} screeningInfoPath={path} onOpen={vi.fn()} />
        </MemoryRouter>
      );

    it('is offered beside the card while a screening is due', () => {
      renderCard(due, '/medical-screening/info');

      const link = screen.getByRole('link', { name: /Physicals: where to go and what to bring/ });
      expect(link).toHaveAttribute('href', '/medical-screening/info');
      // A link of its own, never inside the card's button.
      expect(within(screen.getByRole('button')).queryByRole('link')).not.toBeInTheDocument();
    });

    it('is not offered when nothing is due', () => {
      renderCard(fine, '/medical-screening/info');

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('is not offered when the department does not run the module', () => {
      renderCard(due, undefined);

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });
});
