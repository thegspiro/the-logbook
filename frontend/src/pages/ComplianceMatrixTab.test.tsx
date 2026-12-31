import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { ComplianceMatrix } from '../services/communicationsServices';

const getComplianceMatrix = vi.fn();
vi.mock('../services/api', () => ({
  trainingService: {
    getComplianceMatrix: (...args: unknown[]) => getComplianceMatrix(...args) as unknown,
  },
}));

const downloadCsv = vi.fn();
vi.mock('../utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/csv')>();
  return { ...actual, downloadCsv: (...args: unknown[]) => downloadCsv(...args) as unknown };
});

// Import after the mocks are in place.
import ComplianceMatrixTab from './ComplianceMatrixTab';
import { useAuthStore } from '../stores/authStore';

const dateOffset = (days: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Three members spanning the three standings, so the rail has a group for
 * each and the queue has somewhere to step.
 */
const matrix = (): ComplianceMatrix => ({
  as_of: '2026-08-31',
  threshold_type: 'all_required',
  generated_at: '2026-09-05T12:00:00Z',
  requirements: [
    {
      id: 'r1',
      name: 'Company Training Hours',
      requirement_type: 'hours',
      frequency: 'annual',
      target: 24,
      target_unit: 'hours',
    },
    {
      id: 'r2',
      name: 'SCBA Fit Test',
      requirement_type: 'certification',
      frequency: 'annual',
      target: null,
      target_unit: null,
    },
  ],
  members: [
    {
      user_id: 'u1',
      member_name: 'Doherty, Sean',
      membership_type: 'probationary',
      standing: 'non_compliant',
      completion_pct: 0,
      requirements_met: 0,
      requirements_total: 2,
      requirements: [
        {
          requirement_id: 'r1',
          requirement_name: 'Company Training Hours',
          status: 'in_progress',
          progress_current: 6,
          progress_required: 24,
          progress_unit: 'hours',
          base_required: 24,
          waived_months: 0,
          window_start: '2026-01-01',
          window_end: '2026-12-31',
        },
        {
          requirement_id: 'r2',
          requirement_name: 'SCBA Fit Test',
          status: 'not_started',
          waived_months: 0,
        },
      ],
    },
    {
      user_id: 'u2',
      member_name: 'Halloran, Britt',
      membership_type: 'active',
      standing: 'at_risk',
      completion_pct: 50,
      requirements_met: 1,
      requirements_total: 2,
      requirements: [
        {
          requirement_id: 'r1',
          requirement_name: 'Company Training Hours',
          status: 'in_progress',
          progress_current: 18,
          progress_required: 20,
          progress_unit: 'hours',
          base_required: 24,
          waived_months: 2,
          window_start: '2026-01-01',
          window_end: '2026-12-31',
        },
        {
          requirement_id: 'r2',
          requirement_name: 'SCBA Fit Test',
          status: 'completed',
          expiry_date: dateOffset(400),
        },
      ],
    },
    {
      user_id: 'u3',
      member_name: 'Alvarez, Marisol',
      membership_type: 'senior',
      standing: 'compliant',
      completion_pct: 100,
      requirements_met: 2,
      requirements_total: 2,
      requirements: [
        {
          requirement_id: 'r1',
          requirement_name: 'Company Training Hours',
          status: 'completed',
          progress_current: 30,
          progress_required: 24,
          progress_unit: 'hours',
        },
        {
          requirement_id: 'r2',
          requirement_name: 'SCBA Fit Test',
          status: 'completed',
          expiry_date: dateOffset(500),
        },
      ],
    },
  ],
});

const setUrl = (search: string) => {
  window.history.pushState({}, '', `/training/admin${search}`);
};

afterEach(() => {
  setUrl('');
});

describe('ComplianceMatrixTab', () => {
  beforeEach(() => {
    getComplianceMatrix.mockReset();
    getComplianceMatrix.mockResolvedValue(matrix());
    downloadCsv.mockReset();
    setUrl('');
  });

  it('states the evaluation window the whole screen is judged against', async () => {
    renderWithRouter(<ComplianceMatrixTab />);
    expect(await screen.findByText(/Evaluated through/)).toBeInTheDocument();
    expect(screen.getByText('Aug 31, 2026')).toBeInTheDocument();
    expect(screen.getByText('all requirements met')).toBeInTheDocument();
  });

  it('summarises the roster by standing', async () => {
    renderWithRouter(<ComplianceMatrixTab />);
    expect(
      await screen.findByText(/3 tracked members · 2 requirements · 1 non-compliant, 1 at risk/)
    ).toBeInTheDocument();
  });

  it('groups the queue and orders it worst first', async () => {
    renderWithRouter(<ComplianceMatrixTab />);
    const rail = within(await screen.findByRole('navigation', { name: 'Compliance queue' }));

    expect(rail.getByText('Non-compliant')).toBeInTheDocument();
    expect(rail.getByText('At risk')).toBeInTheDocument();
    expect(rail.getByText('Compliant')).toBeInTheDocument();

    // Worst first: two open items, then one, then none.
    const names = rail.getAllByRole('button').map((b) => b.textContent ?? '');
    expect(names[0]).toContain('Doherty, Sean');
    expect(names[1]).toContain('Halloran, Britt');
    expect(names[2]).toContain('Alvarez, Marisol');
  });

  it('opens on the worst item with its numbers spelled out', async () => {
    renderWithRouter(<ComplianceMatrixTab />);
    expect(await screen.findByRole('heading', { name: 'Doherty, Sean' })).toBeInTheDocument();
    expect(screen.getByText('Member 1 of 3 in the queue')).toBeInTheDocument();
    expect(screen.getByText('6 of 24 hours')).toBeInTheDocument();
    // SCBA Fit Test is a certification: read by state, as on My Training. Its
    // figure and its pill use one word (owner decision 2026-12-22).
    expect(screen.getAllByText('Not recorded')).toHaveLength(2);
    expect(screen.queryByText('Nothing on file')).not.toBeInTheDocument();
  });

  // The reason an override gives may be medical, so the server refuses it there.
  it.each([
    ['offers the Chief override', null, 1],
    ['leaves it out at a shared station', { id: 's1', name: 'Bay desk', areas: ['training'] }, 0],
  ])('%s', async (_name, station, count) => {
    useAuthStore.setState({ user: { permissions: [], station } as never });
    const data = matrix();
    data.requirements = data.requirements.map((r) => (r.id === 'r1' ? { ...r, can_override: true } : r));
    getComplianceMatrix.mockResolvedValue(data);
    renderWithRouter(<ComplianceMatrixTab />);

    await screen.findByRole('heading', { name: 'Doherty, Sean' });
    expect(screen.queryAllByRole('button', { name: /override/i })).toHaveLength(count);
    useAuthStore.setState({ user: null });
  });

  it('steps to the next item in the queue', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ComplianceMatrixTab />);
    await screen.findByRole('heading', { name: 'Doherty, Sean' });

    await user.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByRole('heading', { name: 'Halloran, Britt' })).toBeInTheDocument();
    expect(screen.getByText('Member 2 of 3 in the queue')).toBeInTheDocument();
  });

  it('wraps to the end of the queue when stepping back from the first item', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ComplianceMatrixTab />);
    await screen.findByRole('heading', { name: 'Doherty, Sean' });

    await user.click(screen.getByRole('button', { name: /Previous/ }));
    expect(await screen.findByRole('heading', { name: 'Alvarez, Marisol' })).toBeInTheDocument();
  });

  it('explains a waiver-reduced target on the row it changed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ComplianceMatrixTab />);
    await screen.findByRole('heading', { name: 'Doherty, Sean' });

    await user.click(await screen.findByRole('button', { name: /Halloran, Britt/ }));
    expect(await screen.findByText('Target reduced 24 → 20 hours for 2 waived months')).toBeInTheDocument();
    expect(screen.getByText('18 of 20 hours')).toBeInTheDocument();
  });

  it('links to a member training record that exists', async () => {
    renderWithRouter(<ComplianceMatrixTab />);
    const link = await screen.findByRole('link', { name: /Training record/ });
    expect(link).toHaveAttribute('href', '/members/u1/training');
  });

  describe('arriving from the dashboard link', () => {
    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(matrix());
      setUrl('?status=noncompliant');
    });

    it('filters to the members who are behind and says it did', async () => {
      renderWithRouter(<ComplianceMatrixTab />);
      expect(await screen.findByText('Only members with something open')).toBeInTheDocument();
      expect(screen.getByText('2 members')).toBeInTheDocument();

      const rail = within(screen.getByRole('navigation', { name: 'Compliance queue' }));
      expect(rail.queryByText('Compliant')).not.toBeInTheDocument();
      expect(rail.queryByText('Alvarez, Marisol')).not.toBeInTheDocument();
    });

    it('keeps a member the dashboard flagged but the backend calls compliant', async () => {
      // Where an org sets a compliant threshold below 100%, a member can hold
      // unmet requirements and still be labelled compliant. The dashboard's
      // intervention list has no threshold — it is built from a non-empty
      // unmet list — so filtering by standing hid the very member the
      // coordinator was sent here to look at.
      const m = matrix();
      m.members
        .filter((x) => x.member_name === 'Halloran, Britt')
        .forEach((x) => {
          x.standing = 'compliant';
        });
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(m);

      renderWithRouter(<ComplianceMatrixTab />);

      const rail = within(await screen.findByRole('navigation', { name: 'Compliance queue' }));
      expect(rail.getByRole('button', { name: /Halloran, Britt/ })).toBeInTheDocument();
    });

    it('narrows the requirement axis to requirements someone is behind on', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText('Only members with something open');

      await user.click(screen.getByRole('tab', { name: 'By requirement' }));

      // SCBA Fit Test has one member behind; both requirements stay. Clearing
      // the filter must not change the department-wide percentages.
      expect(await screen.findByText('2 requirements')).toBeInTheDocument();
      expect(screen.getByText('Only requirements someone is behind on')).toBeInTheDocument();
    });

    it('restores the full roster when the chip is cleared', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText('Only members with something open');

      await user.click(screen.getByRole('button', { name: 'Show all members' }));

      expect(await screen.findByText('3 members')).toBeInTheDocument();
      const rail = within(screen.getByRole('navigation', { name: 'Compliance queue' }));
      expect(rail.getByText('Compliant')).toBeInTheDocument();
      // The param goes too, so a refresh does not silently re-filter.
      expect(window.location.search).toBe('');
    });
  });

  describe('without a status param', () => {
    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(matrix());
      setUrl('');
    });

    it('shows the whole roster rather than hiding members nobody asked to hide', async () => {
      renderWithRouter(<ComplianceMatrixTab />);
      expect(await screen.findByText('3 members')).toBeInTheDocument();
      expect(screen.queryByText('Only members with something open')).not.toBeInTheDocument();
    });
  });

  describe('by requirement', () => {
    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(matrix());
      setUrl('');
    });

    it('flips the axis and scores each requirement across the department', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('tab', { name: 'By requirement' }));

      expect(await screen.findByRole('heading', { name: 'Company Training Hours' })).toBeInTheDocument();
      expect(screen.getByText('Requirement 1 of 2 in the queue')).toBeInTheDocument();
      expect(screen.getByText('Members behind')).toBeInTheDocument();
    });

    it('flags a requirement one member is behind on, matching the dashboard', async () => {
      // The dashboard's requirements_at_risk lists a requirement whenever any
      // applicable member has not met it. This screen used its own 85% cutoff,
      // so 2-of-3 met (67%) would have been "Below target" but 9-of-10 (90%)
      // green — concealing the tenth member from a coordinator who arrived
      // from the dashboard's at-risk list.
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('tab', { name: 'By requirement' }));

      const rail = within(await screen.findByRole('navigation', { name: 'Compliance queue' }));
      expect(rail.getByText('Behind')).toBeInTheDocument();
      // SCBA Fit Test: met by 2 of 3, so it is behind, not "holding".
      expect(rail.getByRole('button', { name: /SCBA Fit Test/ })).toBeInTheDocument();
    });

    it('offers a record link for each member behind', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('tab', { name: 'By requirement' }));
      const links = await screen.findAllByRole('link', { name: /Record/ });
      expect(links.map((l) => l.getAttribute('href'))).toContain('/members/u1/training');
    });
  });

  describe('search and sort', () => {
    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(matrix());
      setUrl('');
    });

    it('narrows the queue to matching members', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.type(screen.getByRole('textbox', { name: 'Search members' }), 'alvarez');

      expect(await screen.findByText('1 members')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Doherty/ })).not.toBeInTheDocument();
    });

    it('reorders alphabetically without changing who is in the queue', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('button', { name: 'A–Z' }));

      const rail = within(screen.getByRole('navigation', { name: 'Compliance queue' }));
      // Grouping survives the sort; only the order inside a group changes.
      expect(rail.getByText('Non-compliant')).toBeInTheDocument();
      expect(rail.getAllByRole('button')).toHaveLength(3);
      expect(screen.getByText('3 members')).toBeInTheDocument();
    });
  });

  describe('export', () => {
    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(matrix());
      downloadCsv.mockReset();
      setUrl('');
    });

    it('exports the roster with its standings', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('button', { name: /Export CSV/ }));

      expect(downloadCsv).toHaveBeenCalledTimes(1);
      const [contents, filename] = downloadCsv.mock.calls[0] as [string, string];
      expect(filename).toBe('compliance-matrix.csv');
      expect(contents).toContain('Doherty, Sean');
      expect(contents).toContain('Non-compliant');
    });

    it('exports the members the filter and the search leave on screen', async () => {
      const user = userEvent.setup();
      setUrl('?status=noncompliant');
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('button', { name: /Export CSV/ }));
      const [behind] = downloadCsv.mock.calls[0] as [string, string];
      expect(behind).toContain('Doherty, Sean');
      expect(behind).toContain('Halloran, Britt');
      expect(behind).not.toContain('Alvarez, Marisol');

      await user.type(screen.getByRole('textbox'), 'hall');
      await user.click(screen.getByRole('button', { name: /Export CSV/ }));
      const [searched] = downloadCsv.mock.calls[1] as [string, string];
      expect(searched).toContain('Halloran, Britt');
      expect(searched).not.toContain('Doherty, Sean');
    });

    it('exports the whole roster from the requirement view, whose search is by requirement', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });
      await user.click(screen.getByRole('tab', { name: 'By requirement' }));
      await user.type(screen.getByRole('textbox'), 'SCBA');

      await user.click(screen.getByRole('button', { name: /Export CSV/ }));

      const [contents] = downloadCsv.mock.calls[0] as [string, string];
      expect(contents).toContain('Doherty, Sean');
      expect(contents).toContain('Alvarez, Marisol');
    });

    it('adds an expiry column for each certification requirement', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('heading', { name: 'Doherty, Sean' });

      await user.click(screen.getByRole('button', { name: /Export CSV/ }));

      const [contents] = downloadCsv.mock.calls[0] as [string, string];
      const lines = contents.split(/\r?\n/);
      expect(lines[0]).toContain('SCBA Fit Test expiry');
      // The hours requirement gets no expiry column.
      expect(lines[0]).not.toContain('Company Training Hours expiry');
      const row = (name: string) => lines.find((l) => l.includes(name)) ?? '';
      expect(row('Doherty, Sean')).toMatch(/,Not recorded$/);
      expect(row('Halloran, Britt')).toMatch(new RegExp(`,${dateOffset(400)}$`));
      expect(row('Alvarez, Marisol')).toMatch(new RegExp(`,${dateOffset(500)}$`));
    });
  });

  describe('degraded payloads', () => {
    it('renders a member row when the server omits every added field', async () => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue({
        generated_at: '2026-09-05T12:00:00Z',
        requirements: [{ id: 'r1', name: 'Company Training Hours' }],
        members: [
          {
            user_id: 'u1',
            member_name: 'Boyle, Devon',
            completion_pct: 0,
            requirements: [
              {
                requirement_id: 'r1',
                requirement_name: 'Company Training Hours',
                status: 'not_started',
              },
            ],
          },
        ],
      });

      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByRole('heading', { name: 'Boyle, Devon' })).toBeInTheDocument();
      expect(screen.getByText('Nothing recorded')).toBeInTheDocument();
    });

    it('offers a way forward when there are no requirements to evaluate', async () => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue({
        generated_at: '2026-09-05T12:00:00Z',
        requirements: [],
        members: [],
      });

      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByText('No active training requirements')).toBeInTheDocument();
    });

    it('reports a failed load instead of rendering an empty matrix', async () => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockRejectedValue(new Error('boom'));

      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load compliance matrix');
    });
  });

  describe('a member nothing grades', () => {
    const withLifeMember = (): ComplianceMatrix => {
      const m = matrix();
      m.members.push({
        user_id: 'u4',
        member_name: 'Brennan, Pat',
        membership_type: 'life',
        standing: 'not_applicable',
        completion_pct: null,
        requirements_met: 0,
        requirements_total: 0,
        requirements: [],
      });
      return m;
    };

    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(withLifeMember());
    });

    it('sits in a muted group of its own, after the graded members', async () => {
      renderWithRouter(<ComplianceMatrixTab />);
      const rail = within(await screen.findByRole('navigation', { name: 'Compliance queue' }));

      expect(rail.getByText('Not applicable')).toBeInTheDocument();
      const names = rail.getAllByRole('button').map((b) => b.textContent ?? '');
      expect(names[3]).toContain('Brennan, Pat');
      // No percentage of its own, so not "100%".
      expect(names[3]).toContain('n/a');
      expect(names[3]).not.toContain('100%');
    });

    it('is counted as not applicable in the summary, not as compliant', async () => {
      renderWithRouter(<ComplianceMatrixTab />);
      expect(
        await screen.findByText(/4 tracked members · 2 requirements · 1 non-compliant, 1 at risk, 1 not applicable/)
      ).toBeInTheDocument();
    });

    it('shows N/A as the standing figure in the detail pane', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      const rail = within(await screen.findByRole('navigation', { name: 'Compliance queue' }));
      await user.click(rail.getByRole('button', { name: /Brennan, Pat/ }));

      expect(await screen.findByRole('heading', { name: 'Brennan, Pat' })).toBeInTheDocument();
      expect(screen.getByText('N/A')).toBeInTheDocument();
      expect(screen.getByText('No requirements apply to this member.')).toBeInTheDocument();
    });
  });

  // Owner decision 2026-12-15: an exempt member is graded and shown, and
  // counted in no department figure or attention list.
  describe('an exempt member', () => {
    const withExemptMember = (): ComplianceMatrix => {
      const m = matrix();
      m.members.push({
        user_id: 'u5',
        member_name: 'Quinn, Morgan',
        membership_type: 'active',
        standing: 'exempt',
        completion_pct: 0,
        requirements_met: 0,
        requirements_total: 1,
        requirements: [
          {
            requirement_id: 'r1',
            requirement_name: 'Company Training Hours',
            status: 'in_progress',
            progress_current: 4,
            progress_required: 24,
            progress_unit: 'hours',
            base_required: 24,
            waived_months: 0,
          },
        ],
      });
      return m;
    };

    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(withExemptMember());
    });

    it('sits in an Exempt group of its own, with their real progress', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      const rail = within(await screen.findByRole('navigation', { name: 'Compliance queue' }));

      const names = rail.getAllByRole('button').map((b) => b.textContent ?? '');
      expect(names[3]).toContain('Quinn, Morgan');
      expect(names[3]).toContain('Exempt');
      await user.click(rail.getByRole('button', { name: /Quinn, Morgan/ }));
      expect(await screen.findByRole('heading', { name: 'Quinn, Morgan' })).toBeInTheDocument();
      expect(screen.getByText('4 of 24 hours')).toBeInTheDocument();
    });

    it('is counted as exempt in the summary, in no standing', async () => {
      renderWithRouter(<ComplianceMatrixTab />);
      expect(
        await screen.findByText(/3 tracked members · 2 requirements · 1 non-compliant, 1 at risk, 1 exempt/)
      ).toBeInTheDocument();
    });

    it('is not on the behind list the dashboard links to', async () => {
      setUrl('?status=noncompliant');
      renderWithRouter(<ComplianceMatrixTab />);
      expect(await screen.findByText('2 members')).toBeInTheDocument();
      const rail = within(screen.getByRole('navigation', { name: 'Compliance queue' }));
      expect(rail.queryByText('Quinn, Morgan')).not.toBeInTheDocument();
    });

    it("leaves the exempt member out of a requirement's count", async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByRole('navigation', { name: 'Compliance queue' });
      await user.click(screen.getByRole('tab', { name: 'By requirement' }));
      expect((await screen.findAllByText(/of 3 members met/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/of 4 members met/)).not.toBeInTheDocument();
    });
  });

  describe('an all-clear department', () => {
    it('says nobody is behind rather than showing an empty pane', async () => {
      const clear = matrix();
      clear.members = clear.members.filter((m) => m.standing === 'compliant');
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(clear);
      setUrl('?status=noncompliant');

      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByText('Nobody is behind')).toBeInTheDocument();
      expect(screen.getByText('Nothing in the queue')).toBeInTheDocument();
    });
  });

  describe('member class filter', () => {
    /**
     * Two operational members, an administrative one graded only on an admin
     * requirement, and a custom-tier member nobody has classified.
     */
    const classed = (): ComplianceMatrix => {
      const m = matrix();
      m.requirements.push({
        id: 'r3',
        name: 'Records Management',
        requirement_type: 'courses',
        frequency: 'annual',
        target: null,
        target_unit: null,
      });
      const byId = (id: string) => m.members.find((x) => x.user_id === id);
      const sean = byId('u1');
      const britt = byId('u2');
      const marisol = byId('u3');
      if (!sean || !britt || !marisol) throw new Error('fixture members missing');
      sean.member_class = 'operational';
      britt.member_class = 'operational';
      marisol.member_class = 'administrative';
      marisol.membership_type = 'administrative';
      marisol.requirements_met = 1;
      marisol.requirements_total = 1;
      marisol.requirements = [{ requirement_id: 'r3', requirement_name: 'Records Management', status: 'completed' }];
      m.members.push({
        user_id: 'u4',
        member_name: 'Quinn, Morgan',
        membership_type: 'senior',
        member_class: null,
        standing: 'non_compliant',
        completion_pct: 0,
        requirements_met: 0,
        requirements_total: 1,
        requirements: [{ requirement_id: 'r1', requirement_name: 'Company Training Hours', status: 'not_started' }],
      });
      return m;
    };

    const classSwitch = () => within(screen.getByRole('group', { name: 'Member class' }));
    const railNames = () =>
      within(screen.getByRole('navigation', { name: 'Compliance queue' }))
        .getAllByRole('button')
        .map((b) => b.textContent ?? '');

    beforeEach(() => {
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(classed());
      downloadCsv.mockReset();
      setUrl('');
    });

    it('offers only the classes on the roster, starting on All', async () => {
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);

      const buttons = classSwitch().getAllByRole('button');
      expect(buttons.map((b) => b.textContent)).toEqual(['All', 'Operational', 'Administrative']);
      expect(classSwitch().getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('narrows the roster to one class and remembers it in the URL', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);

      await user.click(classSwitch().getByRole('button', { name: 'Administrative' }));

      expect(await screen.findByText(/1 tracked administrative member · 1 requirement ·/)).toBeInTheDocument();
      const names = railNames();
      expect(names).toHaveLength(1);
      expect(names[0]).toContain('Alvarez, Marisol');
      expect(window.location.search).toBe('?class=administrative');
    });

    it('hides requirements that grade nobody in the class', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);

      await user.click(classSwitch().getByRole('button', { name: 'Administrative' }));
      await user.click(screen.getByRole('tab', { name: 'By requirement' }));

      const names = railNames();
      expect(names).toHaveLength(1);
      expect(names[0]).toContain('Records Management');
      expect(names[0]).toContain('100% of 1 member met');
    });

    it('scores a requirement across the selected class only', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);
      await user.click(screen.getByRole('tab', { name: 'By requirement' }));

      // All: Sean, Britt and the unclassified senior member are graded on it.
      expect(railNames().find((n) => n.includes('Company Training Hours'))).toContain('0% of 3 members met');

      await user.click(classSwitch().getByRole('button', { name: 'Operational' }));

      const names = railNames();
      expect(names.find((n) => n.includes('Company Training Hours'))).toContain('0% of 2 members met');
      expect(names.some((n) => n.includes('Records Management'))).toBe(false);
    });

    it('lists a member with no class only under All', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);
      expect(railNames().some((n) => n.includes('Quinn, Morgan'))).toBe(true);

      await user.click(classSwitch().getByRole('button', { name: 'Operational' }));

      expect(await screen.findByText(/2 tracked operational members/)).toBeInTheDocument();
      expect(railNames().some((n) => n.includes('Quinn, Morgan'))).toBe(false);
    });

    it('opens on the class named in the URL, and All clears it', async () => {
      setUrl('?class=operational&status=noncompliant');
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByText(/2 tracked operational members/)).toBeInTheDocument();
      expect(classSwitch().getByRole('button', { name: 'Operational' })).toHaveAttribute('aria-pressed', 'true');

      await user.click(classSwitch().getByRole('button', { name: 'All' }));

      expect(await screen.findByText(/4 tracked members/)).toBeInTheDocument();
      // Only the class param goes; the dashboard's status filter stays.
      expect(window.location.search).toBe('?status=noncompliant');
    });

    it('ignores an unrecognised class in the URL', async () => {
      setUrl('?class=bogus');
      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByText(/4 tracked members/)).toBeInTheDocument();
      expect(classSwitch().getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('exports only the selected class, with each member class', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);

      await user.click(classSwitch().getByRole('button', { name: 'Administrative' }));
      await user.click(screen.getByRole('button', { name: /Export CSV/ }));

      const [contents] = downloadCsv.mock.calls[0] as [string, string];
      expect(contents).toContain('Member class');
      expect(contents).toContain('Alvarez, Marisol');
      expect(contents).not.toContain('Doherty, Sean');
    });

    it('prints the selected class', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const user = userEvent.setup();
      renderWithRouter(<ComplianceMatrixTab />);
      await screen.findByText(/4 tracked members/);

      await user.click(screen.getByRole('button', { name: /Print/ }));
      expect(open).toHaveBeenLastCalledWith('/training/print/compliance', '_blank');

      await user.click(classSwitch().getByRole('button', { name: 'Operational' }));
      await user.click(screen.getByRole('button', { name: /Print/ }));
      expect(open).toHaveBeenLastCalledWith('/training/print/compliance?class=operational', '_blank');
      open.mockRestore();
    });

    it('is not offered when the roster holds a single class', async () => {
      const single = classed();
      single.members = single.members.filter((x) => x.member_class === 'operational');
      getComplianceMatrix.mockReset();
      getComplianceMatrix.mockResolvedValue(single);

      renderWithRouter(<ComplianceMatrixTab />);

      expect(await screen.findByText(/2 tracked members/)).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Member class' })).not.toBeInTheDocument();
    });
  });

  it('waits for the request before drawing a verdict', async () => {
    getComplianceMatrix.mockReset();
    getComplianceMatrix.mockReturnValue(new Promise(() => {}));

    renderWithRouter(<ComplianceMatrixTab />);

    await waitFor(() => {
      expect(screen.getByRole('status')).toBeInTheDocument();
    });
    // Nothing is asserted about compliance until the request settles.
    expect(screen.queryByRole('navigation', { name: 'Compliance queue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
