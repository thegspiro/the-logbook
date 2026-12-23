/**
 * The loaded election detail page (workflow review W50).
 *
 * The panels under each tab are stubbed: what is asserted here is the page's
 * own summary, stepper, tab panel and ballot-email control.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getElection = vi.fn();
const getPendingPackages = vi.fn();
const params: { electionId: string; '*'?: string } = { electionId: 'e-1' };
vi.mock('../services/api', () => ({
  // Read by the Governance section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  electionService: {
    getElection: (...a: unknown[]) => getElection(...a) as unknown,
    getSettings: vi.fn().mockResolvedValue({}),
    getCandidates: vi.fn().mockResolvedValue([]),
    getManualBallotBatches: vi.fn().mockResolvedValue({ batches: [] }),
  },
  eventService: { getEvents: vi.fn().mockResolvedValue([]) },
  meetingsService: { getMeetings: vi.fn().mockResolvedValue({ meetings: [] }) },
}));
vi.mock('../modules/prospective-members/services/api', () => ({
  electionPackageService: {
    getPackages: vi.fn().mockResolvedValue([]),
    getPendingPackages: (...a: unknown[]) => getPendingPackages(...a) as unknown,
  },
  applicantService: { getApplicants: vi.fn().mockResolvedValue([]) },
}));
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useParams: () => params };
});
vi.mock('../stores/authStore', () => {
  const state = { checkPermission: () => true, user: { id: 'u-1' } };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});

const { stub } = vi.hoisted(() => ({
  stub: (name: string) => ({ [name]: () => null, default: () => null }),
}));
vi.mock('../components/ElectionResults', () => stub('ElectionResults'));
vi.mock('../components/ElectionBallot', () => stub('ElectionBallot'));
vi.mock('../components/CandidateManagement', () => stub('CandidateManagement'));
vi.mock('../components/BallotBuilder', () => stub('BallotBuilder'));
vi.mock('../components/MeetingAttendance', () => stub('MeetingAttendance'));
vi.mock('../components/VoterOverrideManagement', () => stub('VoterOverrideManagement'));
vi.mock('../components/ProxyVotingManagement', () => stub('ProxyVotingManagement'));
vi.mock('../modules/elections/components/EligibilityRoster', () => stub('EligibilityRoster'));
vi.mock('../modules/elections/components/RunoffChain', () => stub('RunoffChain'));
vi.mock('../modules/elections/components/PublishResultsPanel', () => stub('PublishResultsPanel'));
vi.mock('../components/election-detail/NominationsPanel', () => stub('NominationsPanel'));
vi.mock('../components/election-detail/LiveTurnoutPanel', () => stub('LiveTurnoutPanel'));
vi.mock('../components/election-detail/PaperBallotBatchesPanel', () => stub('PaperBallotBatchesPanel'));

import ElectionDetailPage from './ElectionDetailPage';

const election = (over: Record<string, unknown> = {}) => ({
  id: 'e-1',
  organization_id: 'org-1',
  title: 'Officer Election',
  election_type: 'general',
  status: 'open',
  start_date: '2026-09-30T14:00:00Z',
  end_date: '2099-10-08T02:00:00Z',
  positions: ['Captain'],
  ballot_items: [],
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  is_runoff: false,
  runoff_round: 0,
  created_at: '2026-09-30T00:00:00Z',
  updated_at: '2026-09-30T00:00:00Z',
  ...over,
});

const renderPage = async () => {
  window.history.replaceState({}, '', '/elections/e-1');
  renderWithRouter(<ElectionDetailPage />);
  // The title is the page's h1 now, drawn by the shared Governance header.
  await screen.findByRole('heading', { name: 'Officer Election', level: 1 });
};

describe('ElectionDetailPage, loaded', () => {
  beforeEach(() => {
    getElection.mockReset();
    getElection.mockResolvedValue(election());
    getPendingPackages.mockReset();
    getPendingPackages.mockResolvedValue([]);
    delete params['*'];
  });

  // A plurality election read "Voting Method: Simple Majority", because the
  // create form stores every one-choice rule as simple_majority.
  it('states how the winner is decided, not only how a ballot is marked', async () => {
    await renderPage();
    expect(screen.getByText('One choice per voter')).toBeInTheDocument();
    expect(screen.getByText('Most Votes (Plurality)')).toBeInTheDocument();
    expect(screen.queryByText('Simple Majority')).not.toBeInTheDocument();
  });

  it('marks the current step of the lifecycle', async () => {
    await renderPage();
    const progress = screen.getByRole('list', { name: 'Election progress' });
    expect(within(progress).getByRole('listitem', { current: 'step' })).toHaveTextContent('Voting Open');
  });

  // Sections are addresses now, so the header links to them and marks the
  // open one; the Overview is the election's own address.
  it('links each section from the header and marks the Overview as open', async () => {
    await renderPage();
    const sections = screen.getByRole('navigation', { name: 'Election sections' });
    expect(within(sections).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(within(sections).getByRole('link', { name: /^Ballot/ })).toHaveAttribute('href', '/elections/e-1/ballot');
  });

  // The reason was a hover title on a disabled button.
  // A plain position is on the emailed ballot since the 2026-10-05 ballot
  // convergence, so a positions-only election can mail ballots.
  it('lets a positions-only election send ballot emails', async () => {
    await renderPage();
    const send = screen.getByRole('button', { name: 'Send Ballot Emails' });
    expect(send).toBeEnabled();
    expect(screen.queryByText(/Ballot emails need ballot items/)).not.toBeInTheDocument();
  });

  // Only upcoming records are listed, so once the meeting had passed the
  // select read "No linked meeting" about an election that had one.
  it('shows a linked meeting that is not in the list as linked', async () => {
    getElection.mockResolvedValue(election({ status: 'draft', event_id: 'ev-old', meeting_date: '2020-01-05' }));
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: '(change)' }));
    const link = screen.getByRole('combobox', { name: 'Linked meeting or event' });
    expect(link).toHaveValue('event:ev-old');
    expect(within(link).getByRole('option', { name: /^Currently linked/ })).toBeInTheDocument();
  });

  it('reports pending applications that could not be loaded instead of none', async () => {
    const user = userEvent.setup();
    getPendingPackages.mockRejectedValue(new Error('Server unavailable'));
    getElection.mockResolvedValue(election({ status: 'draft' }));
    params['*'] = 'ballot';
    await renderPage();
    await user.click(screen.getByRole('button', { name: /Pending Member Applications/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
