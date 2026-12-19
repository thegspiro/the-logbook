/**
 * ReportingLinesPage — the org chart drawn from each member's Reports To.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ReportingLineMember, ReportingLines } from '../../../types/user';

const mocks = vi.hoisted(() => ({ getReportingLines: vi.fn() }));

vi.mock('../../../services/api', () => ({
  memberStatusService: { getReportingLines: (...a: unknown[]) => mocks.getReportingLines(...a) as unknown },
}));

// The department's own wording for a stored rank code, deliberately unlike the
// code itself so a page that prints the code cannot pass by accident.
vi.mock('../../../hooks/useRanks', () => ({
  useRanks: () => ({
    formatRank: (code: string | null | undefined) =>
      code
        ? (({ fire_chief: 'Chief of Department', firefighter: 'Firefighter II' } as Record<string, string>)[code] ??
          code)
        : '',
  }),
}));

import ReportingLinesPage from './ReportingLinesPage';

const m = (id: string, name: string, supervisor_id: string | null = null, extra: Partial<ReportingLineMember> = {}) =>
  ({
    id,
    name,
    rank: null,
    station: null,
    membership_number: null,
    supervisor_id,
    supervised_since: supervisor_id ? '2026-11-03' : null,
    supervisor_not_current: false,
    in_loop: false,
    ...extra,
  }) satisfies ReportingLineMember;

const lines = (members: ReportingLineMember[]): ReportingLines => ({ as_of: '2026-12-16', members });

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/members/admin/reporting-lines']}>
      <ReportingLinesPage />
    </MemoryRouter>
  );

describe('ReportingLinesPage', () => {
  beforeEach(() => {
    mocks.getReportingLines.mockReset();
  });

  it("shows each member's rank in the department's wording, not the stored code", async () => {
    mocks.getReportingLines.mockResolvedValue(
      lines([
        m('chief', 'Morgan Chief', null, { rank: 'fire_chief', station: 'Station 1' }),
        m('ff', 'Riley Firefighter', 'chief'),
      ])
    );
    renderPage();

    const chart = await screen.findByRole('list', { name: 'Reporting lines' });
    expect(within(chart).getByText('Chief of Department · Station 1')).toBeInTheDocument();
    expect(within(chart).queryByText(/fire_chief/)).not.toBeInTheDocument();
  });

  it('draws each line under its top with links to the profiles', async () => {
    mocks.getReportingLines.mockResolvedValue(
      lines([
        m('cpt', 'Casey Captain', 'chief', { rank: 'Captain', station: 'Station 1' }),
        m('chief', 'Morgan Chief', null, { rank: 'Chief' }),
        m('ff', 'Riley Firefighter', 'cpt'),
        m('solo', 'Sam Solo'),
      ])
    );
    renderPage();

    const chart = await screen.findByRole('list', { name: 'Reporting lines' });
    expect(within(chart).getByRole('link', { name: 'Morgan Chief' })).toHaveAttribute('href', '/members/chief');
    expect(within(chart).getByRole('link', { name: 'Riley Firefighter' })).toHaveAttribute('href', '/members/ff');
    expect(within(chart).getByText('1 direct report · 2 in all')).toBeInTheDocument();
    expect(within(chart).getByText('Captain · Station 1 · since Nov 3, 2026')).toBeInTheDocument();
    expect(screen.getByText(/2 members report to someone, in 1 line\./)).toBeInTheDocument();

    const outside = screen.getByRole('region', { name: 'Not in a reporting line' });
    expect(within(outside).getByRole('link', { name: 'Sam Solo' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Reporting Lines' })).toBeInTheDocument();
  });

  it('collapses and expands a branch', async () => {
    mocks.getReportingLines.mockResolvedValue(
      lines([m('chief', 'Morgan Chief'), m('ff', 'Riley Firefighter', 'chief')])
    );
    renderPage();
    const toggle = await screen.findByRole('button', { name: 'Hide the 1 member under Morgan Chief' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(toggle);
    expect(screen.queryByRole('link', { name: 'Riley Firefighter' })).not.toBeInTheDocument();
    const reopened = screen.getByRole('button', { name: 'Show the 1 member under Morgan Chief' });
    expect(reopened).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(reopened);
    expect(screen.getByRole('link', { name: 'Riley Firefighter' })).toBeInTheDocument();
  });

  it('flags members whose supervisor is no longer current, and loops', async () => {
    mocks.getReportingLines.mockResolvedValue(
      lines([
        m('a', 'Alex Alpha', 'b', { in_loop: true }),
        m('b', 'Blake Bravo', 'a', { in_loop: true }),
        m('orphan', 'Orla Orphan', null, { supervisor_not_current: true }),
      ])
    );
    renderPage();

    const former = await screen.findByRole('region', { name: /no longer a current member/ });
    expect(within(former).getByRole('link', { name: 'Orla Orphan' })).toBeInTheDocument();

    const loop = screen.getByRole('list', { name: 'Members on a supervision loop' });
    expect(within(loop).getByRole('link', { name: 'Alex Alpha' })).toBeInTheDocument();
    expect(within(loop).getByRole('link', { name: 'Blake Bravo' })).toBeInTheDocument();
  });

  it('keeps the former-supervisor warning when no line is left', async () => {
    mocks.getReportingLines.mockResolvedValue(
      lines([m('orphan', 'Orla Orphan', null, { supervisor_not_current: true }), m('solo', 'Sam Solo')])
    );
    renderPage();
    const former = await screen.findByRole('region', { name: /no longer a current member/ });
    expect(within(former).getByRole('link', { name: 'Orla Orphan' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No reporting lines yet' })).not.toBeInTheDocument();
  });

  it('says so when nobody reports to anyone', async () => {
    mocks.getReportingLines.mockResolvedValue(lines([m('solo', 'Sam Solo')]));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'No reporting lines yet' })).toBeInTheDocument();
  });

  it('offers a retry when the chart cannot be loaded', async () => {
    mocks.getReportingLines.mockRejectedValueOnce(new Error('Network down'));
    mocks.getReportingLines.mockResolvedValueOnce(lines([m('chief', 'Morgan Chief'), m('ff', 'Riley F', 'chief')]));
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Network down');
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Riley F' })).toBeInTheDocument();
  });
});
