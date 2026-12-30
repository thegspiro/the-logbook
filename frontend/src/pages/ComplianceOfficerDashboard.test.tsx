import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { STATION_DEVICE_KEY } from '../utils/stationDevice';
import { NO_FILES_AT_STATIONS } from '../utils/stationFiles';

const mockToastError = vi.fn();

vi.mock('react-hot-toast', () => ({
  default: {
    error: (...args: unknown[]) => {
      mockToastError(...args);
    },
  },
}));

const mockGetAnnualReport = vi.fn();
const mockGetISOReadiness = vi.fn();
const mockGetRecordCompleteness = vi.fn();
const mockGetAttestations = vi.fn();
const mockCreateAttestation = vi.fn();
const mockExportAnnualReport = vi.fn();
const mockGetIncompleteRecords = vi.fn();
const mockGetComplianceForecast = vi.fn();

/** The forecast endpoint's envelope, with not-applicable averages unless given. */
const forecastReport = (members: unknown[], averages: Record<string, unknown> = {}) => ({
  members,
  averages: {
    current: { pct: null, standing: 'not_applicable' },
    days_30: { pct: null, standing: 'not_applicable' },
    days_60: { pct: null, standing: 'not_applicable' },
    days_90: { pct: null, standing: 'not_applicable' },
    ...averages,
  },
});

vi.mock('../services/trainingServices', () => ({
  complianceOfficerService: {
    getAnnualReport: (...args: unknown[]) => mockGetAnnualReport(...args) as unknown,
    getISOReadiness: (...args: unknown[]) => mockGetISOReadiness(...args) as unknown,
    getRecordCompleteness: (...args: unknown[]) => mockGetRecordCompleteness(...args) as unknown,
    getAttestations: (...args: unknown[]) => mockGetAttestations(...args) as unknown,
    createAttestation: (...args: unknown[]) => mockCreateAttestation(...args) as unknown,
    exportAnnualReport: (...args: unknown[]) => mockExportAnnualReport(...args) as unknown,
    getIncompleteRecords: (...args: unknown[]) => mockGetIncompleteRecords(...args) as unknown,
  },
  reportExportService: {
    getComplianceForecast: (...args: unknown[]) => mockGetComplianceForecast(...args) as unknown,
  },
}));

import ComplianceOfficerDashboard from './ComplianceOfficerDashboard';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';

const signedInWith = (permissions: string[]): CurrentUser => ({
  id: 'u-1',
  username: 'officer',
  email: 'officer@example.test',
  organization_id: 'org-1',
  timezone: 'UTC',
  roles: [],
  positions: [],
  rank: null,
  membership_type: null,
  permissions,
  is_active: true,
  email_verified: true,
  mfa_enabled: false,
  password_expired: false,
  must_change_password: false,
});

const mockAnnualReport = {
  year: 2026,
  generated_at: '2026-03-01T00:00:00Z',
  executive_summary: {
    overall_compliance_pct: 85,
    fully_compliant_members: 18,
    total_members: 20,
    total_training_hours: 1200,
    total_admin_hours: 350,
    total_contributed_hours: 1550,
    training_points_estimate: 6.3,
    training_points_possible: 9.0,
    scope_note: 'Measures training only — not a PPC.',
    total_certifications_active: 45,
    total_certifications_expired: 2,
    iso_readiness_pct: 82,
  },
  admin_hours_summary: {
    total_approved_hours: 350,
    total_pending_hours: 25,
    total_entries: 120,
    by_category: [
      {
        category_id: 'cat-1',
        category_name: 'Board Meetings',
        approved_hours: 200,
        pending_hours: 10,
        total_entries: 60,
      },
      { category_id: 'cat-2', category_name: 'Fundraising', approved_hours: 150, pending_hours: 15, total_entries: 60 },
    ],
  },
  recertification_summary: {
    active_pathways: 5,
    tasks_completed: 30,
    tasks_pending: 8,
    tasks_expired: 1,
  },
  instructor_summary: {
    active_instructors: 6,
    active_qualifications: 12,
    expiring_qualifications: 2,
  },
  multi_agency_summary: {
    total_exercises: 4,
    nims_compliant_exercises: 3,
    total_participants: 50,
  },
  effectiveness_summary: {
    total_evaluations: 15,
    avg_reaction_rating: 4.2,
    avg_knowledge_gain: 12,
  },
  record_completeness: {
    total_records: 200,
    completeness_pct: 92,
    nfpa_1401_compliant: true,
    field_details: [
      { field_name: 'date', fill_rate_pct: 100, records_with_value: 200 },
      { field_name: 'instructor', fill_rate_pct: 95, records_with_value: 190 },
    ],
  },
  requirement_analysis: [],
  member_compliance: [],
};

describe('ComplianceOfficerDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAnnualReport.mockResolvedValue(mockAnnualReport);
    mockGetISOReadiness.mockResolvedValue({
      year: 2026,
      overall_readiness_pct: 78,
      categories: [],
    });
    mockGetRecordCompleteness.mockResolvedValue({
      total_records: 200,
      overall_completeness_pct: 91,
      nfpa_1401_compliant: true,
      period_start: '2025-01-01',
      period_end: '2025-12-31',
      fields: [],
    });
    mockGetAttestations.mockResolvedValue([]);
    mockGetComplianceForecast.mockResolvedValue(forecastReport([]));
    // A compliance officer: the hub's training.manage plus the grant the
    // configuration page needs.
    useAuthStore.setState({ user: signedInWith(['training.manage', 'compliance.manage']) });
  });

  it('renders the Configure action', () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    expect(screen.getByText('Configure')).toBeInTheDocument();
  });

  describe('the Configure action', () => {
    it('opens the compliance configuration page', async () => {
      window.history.replaceState({}, '', '/training/admin?page=compliance&tab=annual-report');
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      await userEvent.click(screen.getByRole('button', { name: 'Configure' }));

      expect(window.location.pathname).toBe('/training/compliance-config');
    });

    it('is not offered on settings.manage, which the page refuses', () => {
      useAuthStore.setState({ user: signedInWith(['training.manage', 'settings.manage']) });
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      expect(screen.queryByRole('button', { name: 'Configure' })).not.toBeInTheDocument();
    });

    // The hub admits training.manage, but the configuration page and
    // PUT /compliance/config do not; the button would open a refusal.
    it('is not offered on training.manage alone', () => {
      useAuthStore.setState({ user: signedInWith(['training.manage']) });
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      expect(screen.queryByRole('button', { name: 'Configure' })).not.toBeInTheDocument();
    });

    it('is not offered before the signed-in user has loaded', () => {
      useAuthStore.setState({ user: null });
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      expect(screen.queryByRole('button', { name: 'Configure' })).not.toBeInTheDocument();
    });
  });

  it('shows loading state initially', () => {
    mockGetAnnualReport.mockReturnValue(new Promise(() => {}));
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    // The AnnualReportSection is rendered by default and shows a loading spinner
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('renders Annual Report section by default when no tab is provided', async () => {
    renderWithRouter(<ComplianceOfficerDashboard />);

    await waitFor(() => {
      expect(screen.getByText(/Annual Compliance Report/)).toBeInTheDocument();
    });

    expect(mockGetAnnualReport).toHaveBeenCalledWith(new Date().getFullYear());
  });

  it('renders Annual Report section for an unrecognized tab', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="bogus" />);

    await waitFor(() => {
      expect(screen.getByText(/Annual Compliance Report/)).toBeInTheDocument();
    });
  });

  it('renders the ISO Readiness section when activeTab is iso-readiness', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="iso-readiness" />);

    await waitFor(() => {
      expect(screen.getByText(/ISO\/FSRS Readiness Assessment/)).toBeInTheDocument();
    });

    expect(mockGetISOReadiness).toHaveBeenCalledWith();
  });

  it('renders the Record Quality section when activeTab is record-completeness', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="record-completeness" />);

    await waitFor(() => {
      expect(screen.getByText(/Training Record Quality/)).toBeInTheDocument();
    });

    expect(mockGetRecordCompleteness).toHaveBeenCalledWith();
  });

  it('renders the Attestations section when activeTab is attestations', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="attestations" />);

    await waitFor(() => {
      expect(screen.getByText(/Compliance Attestations/)).toBeInTheDocument();
    });

    expect(mockGetAttestations).toHaveBeenCalledWith();
  });

  describe('attestation form (CS-8)', () => {
    const attestation = {
      attestation_id: 'att-1',
      period_type: 'quarterly',
      period_year: 2026,
      period_quarter: 3,
      compliance_percentage: 81.3,
      compliance_as_of: '2026-09-30',
      notes: '',
      areas_reviewed: [],
      exceptions: [],
      attested_at: '2026-10-05T12:00:00Z',
      attested_by: 'user-1',
      created_at: '2026-10-05T12:00:00Z',
    };

    beforeEach(() => {
      mockCreateAttestation.mockReset();
      mockCreateAttestation.mockResolvedValue(attestation);
    });

    it('asks for no percentage and sends the quarter of a quarterly attestation', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceOfficerDashboard activeTab="attestations" />);

      await user.click(await screen.findByRole('button', { name: 'New Attestation' }));
      expect(screen.queryByLabelText('Compliance %')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Quarter')).not.toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('Period Type'), 'quarterly');
      await user.selectOptions(screen.getByLabelText('Quarter'), '3');
      await user.click(screen.getByRole('button', { name: 'Submit Attestation' }));

      expect(mockCreateAttestation).toHaveBeenCalledTimes(1);
      const sent = mockCreateAttestation.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(sent).toMatchObject({ period_type: 'quarterly', period_quarter: 3 });
      expect(sent).not.toHaveProperty('compliance_percentage');
      expect(await screen.findByText('81.3%')).toBeInTheDocument();
      expect(screen.getByText('as of Sep 30, 2026')).toBeInTheDocument();
    });

    it('sends no quarter for an annual attestation', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceOfficerDashboard activeTab="attestations" />);

      await user.click(await screen.findByRole('button', { name: 'New Attestation' }));
      await user.click(screen.getByRole('button', { name: 'Submit Attestation' }));

      expect(mockCreateAttestation.mock.calls[0]?.[0]).not.toHaveProperty('period_quarter');
    });

    it('shows N/A for an attestation with no graded member', async () => {
      mockGetAttestations.mockResolvedValue([{ ...attestation, compliance_percentage: null }]);
      renderWithRouter(<ComplianceOfficerDashboard activeTab="attestations" />);

      expect(await screen.findByText('N/A')).toBeInTheDocument();
    });
  });

  it('displays admin hours and total contributed hours in annual report', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    await waitFor(() => {
      expect(screen.getByText(/Annual Compliance Report/)).toBeInTheDocument();
    });

    expect(screen.getByText('Admin Hours')).toBeInTheDocument();
    expect(screen.getByText('Total Contributed')).toBeInTheDocument();
  });

  it('reads a requirement nobody is held to as not applicable, not 0%', async () => {
    mockGetAnnualReport.mockResolvedValue({
      ...mockAnnualReport,
      requirement_analysis: [
        {
          requirement_id: 'r1',
          name: 'Pump Operations',
          type: 'courses',
          members_compliant: 0,
          members_total: 0,
          compliance_pct: 0,
        },
        {
          requirement_id: 'r2',
          name: 'Annual Hazmat Hours',
          type: 'hours',
          members_compliant: 0,
          members_total: 27,
          compliance_pct: 0,
        },
      ],
    });
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    const pump = await screen.findByRole('row', { name: /Pump Operations/ });
    expect(within(pump).getByText('Not applicable')).toBeInTheDocument();
    const hazmat = screen.getByRole('row', { name: /Annual Hazmat Hours/ });
    expect(within(hazmat).getByText('0%')).toBeInTheDocument();
  });

  it("colours figures by the department's own standing, not a fixed percentage", async () => {
    // 85% reads as at risk where the department's bar is 90.
    const base = { type: 'hours', members_total: 20 };
    mockGetAnnualReport.mockResolvedValue({
      ...mockAnnualReport,
      requirement_analysis: [
        {
          ...base,
          requirement_id: 'r1',
          name: 'Pump Hours',
          members_compliant: 19,
          compliance_pct: 95,
          status: 'at_risk',
        },
        {
          ...base,
          requirement_id: 'r2',
          name: 'Ladder Hours',
          members_compliant: 20,
          compliance_pct: 100,
          status: 'compliant',
        },
      ],
    });
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    const pump = await screen.findByRole('row', { name: /Pump Hours/ });
    const ladder = screen.getByRole('row', { name: /Ladder Hours/ });
    expect(within(pump).getByText('95%').className).toMatch(/yellow|amber/);
    expect(within(ladder).getByText('100%').className).toMatch(/green/);
  });

  it('shows admin hours by category breakdown', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    await waitFor(() => {
      expect(screen.getByText('Admin Hours by Category')).toBeInTheDocument();
    });

    expect(screen.getByText('Board Meetings')).toBeInTheDocument();
    expect(screen.getByText('Fundraising')).toBeInTheDocument();
  });

  it('reports an annual report export failure instead of failing silently', async () => {
    mockExportAnnualReport.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith('Failed to export annual compliance report');
    });
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  });

  it('asks for no annual report file at a shared station, and says why', async () => {
    localStorage.setItem(STATION_DEVICE_KEY, '1');
    try {
      mockExportAnnualReport.mockReset();
      const user = userEvent.setup();
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

      expect(mockToastError).toHaveBeenCalledWith(NO_FILES_AT_STATIONS);
      expect(mockExportAnnualReport).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem(STATION_DEVICE_KEY);
    }
  });

  // A failed year replaced the whole section — year picker included — with a
  // bare message, so the officer could neither retry nor pick another year.
  describe('an annual report that fails to load', () => {
    beforeEach(() => {
      mockGetAnnualReport.mockReset();
      mockGetAnnualReport.mockRejectedValue(new Error('offline'));
    });

    it('keeps the year picker beside the error, and loads the year picked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load annual compliance report');
      const yearPicker = screen.getByRole('combobox', { name: 'Report year' });
      const lastYear = new Date().getFullYear() - 1;
      mockGetAnnualReport.mockResolvedValue({ ...mockAnnualReport, year: lastYear });

      await user.selectOptions(yearPicker, String(lastYear));

      expect(mockGetAnnualReport).toHaveBeenLastCalledWith(lastYear);
      expect(await screen.findByText(`Annual Compliance Report — ${lastYear}`)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('loads the same year again from Try again', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);
      await screen.findByRole('alert');
      mockGetAnnualReport.mockResolvedValue(mockAnnualReport);

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(mockGetAnnualReport).toHaveBeenCalledTimes(2);
      expect(mockGetAnnualReport).toHaveBeenLastCalledWith(new Date().getFullYear());
      expect(await screen.findByText('Members Compliant')).toBeInTheDocument();
    });
  });

  // The annual report could be asked for again; the other four sections said
  // they had failed and left the officer to leave the tab and come back.
  describe('another section that fails to load', () => {
    it.each([
      ['iso-readiness', 'Failed to load ISO readiness data', mockGetISOReadiness],
      ['record-completeness', 'Failed to load record completeness data', mockGetRecordCompleteness],
      ['attestations', 'Failed to load attestation history', mockGetAttestations],
      ['forecast', 'Failed to load compliance forecast', mockGetComplianceForecast],
    ])('loads %s again from Try again', async (tab, message, loader) => {
      loader.mockReset();
      loader.mockRejectedValue(new Error('offline'));
      const user = userEvent.setup();
      renderWithRouter(<ComplianceOfficerDashboard activeTab={tab} />);
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      loader.mockClear();

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(loader).toHaveBeenCalledTimes(1);
    });
  });

  it('renders the Forecast section when activeTab is forecast', async () => {
    renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

    await waitFor(() => {
      // With empty forecast data, the section shows an empty state message
      expect(screen.getByText('No forecast data available.')).toBeInTheDocument();
    });

    expect(mockGetComplianceForecast).toHaveBeenCalledWith();
  });

  describe('the forecast current column', () => {
    beforeEach(() => {
      // Pitfall #28: reset before installing this block's default so a queued
      // one-shot from another block cannot leak in.
      mockGetComplianceForecast.mockReset();
      mockGetComplianceForecast.mockResolvedValue(
        forecastReport([
          {
            user_id: 'u-at-risk',
            user_name: 'Ada Risk',
            current_compliance_percentage: 85,
            current_standing: 'at_risk',
            forecast_30_days: 84,
            forecast_60_days: 83,
            forecast_90_days: 82,
            at_risk_requirements: [],
            expiring_certifications: [],
          },
          {
            user_id: 'u-compliant',
            user_name: 'Cy Lowbar',
            current_compliance_percentage: 60,
            current_standing: 'compliant',
            forecast_30_days: 59,
            forecast_60_days: 58,
            forecast_90_days: 57,
            at_risk_requirements: [],
            expiring_certifications: [],
          },
        ])
      );
    });

    it('is coloured by the standing the server classified', async () => {
      // The same member must read the same on this dashboard as on the
      // Training Enhancements tab and the compliance matrix: by the
      // department's or the profile's thresholds, not a fixed 80 / 50.
      renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

      const atRisk = await screen.findByText('85.0%');
      expect(atRisk).toHaveClass('text-orange-700');
      expect(atRisk).not.toHaveClass('text-green-500');
      expect(screen.getByText('60.0%')).toHaveClass('text-green-700');
    });
  });
  describe('the forecast projections and averages', () => {
    const member = {
      user_id: 'u-1',
      user_name: 'Ada Risk',
      current_compliance_percentage: 85,
      current_standing: 'at_risk',
      forecast_30_days: 59,
      forecast_30_standing: 'compliant',
      forecast_60_days: 58,
      forecast_60_standing: 'at_risk',
      forecast_90_days: 57,
      forecast_90_standing: 'non_compliant',
      at_risk_requirements: [],
      expiring_certifications: [],
    };

    beforeEach(() => {
      // Pitfall #28: reset before this block's default.
      mockGetComplianceForecast.mockReset();
      mockGetComplianceForecast.mockResolvedValue(
        forecastReport([member], {
          // Deliberately not the mean of the rows: the screen reports the
          // server's figure and standing, it does not compute its own.
          current: { pct: 71.5, standing: 'at_risk' },
          days_30: { pct: 59, standing: 'compliant' },
          days_60: { pct: 58, standing: 'non_compliant' },
          days_90: { pct: 88, standing: 'non_compliant' },
        })
      );
    });

    it("says the projections are each member's standing on that day", async () => {
      // Graded as the matrix would grade them 30, 60 and 90 days out, not by
      // subtracting expiring certificates (owner decision 2026-11-21).
      renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

      expect(
        await screen.findByText(/standing 30, 60 and 90 days from now if nothing new is logged/)
      ).toBeInTheDocument();
      expect(screen.queryByText(/based on expiring certifications/)).not.toBeInTheDocument();
    });

    it("colours each member's projection by the standing the server classified", async () => {
      // A profile bar of 50 makes 59% compliant; a fixed 80 / 50 band read it yellow.
      renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

      const table = await screen.findByRole('table');
      expect(within(table).getByText('59.0%')).toHaveClass('text-green-700');
      expect(within(table).getByText('58.0%')).toHaveClass('text-orange-700');
      expect(within(table).getByText('57.0%')).toHaveClass('text-red-700');
    });

    it("shows the server's averages, coloured by the department's standing", async () => {
      renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

      const current = await screen.findByText('71.5%');
      expect(current).toHaveClass('text-orange-700');
      // 88% under a department bar of 100 is not compliant, whatever 80 / 60 said.
      expect(screen.getByText('88.0%')).toHaveClass('text-red-700');
    });

    it('counts expiring certificates under that name, not as members at risk', async () => {
      // Ada's standing is At Risk with nothing expiring; a card titled
      // "At Risk" that counted only expiring certificates read 0 beside her.
      mockGetComplianceForecast.mockResolvedValue(
        forecastReport([
          member,
          {
            ...member,
            user_id: 'u-2',
            user_name: 'Ben Lapse',
            current_standing: 'compliant',
            expiring_certifications: [{ name: 'EMT' }, { name: 'CPR' }],
          },
        ])
      );
      renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

      const table = await screen.findByRole('table');
      expect(screen.queryByText('At Risk')).not.toBeInTheDocument();
      expect(screen.getByText('Certs Expiring in 90 Days')).toBeInTheDocument();
      // Ben's row reads 2, and so does the card: two certificates, not one member.
      expect(within(table).getAllByText('2', { exact: true })).toHaveLength(1);
      expect(screen.getAllByText('2', { exact: true })).toHaveLength(2);
    });

    it('reads N/A, muted, for an average no member is graded at', async () => {
      mockGetComplianceForecast.mockResolvedValue(
        forecastReport([{ ...member, forecast_90_days: null, forecast_90_standing: 'not_applicable' }])
      );
      renderWithRouter(<ComplianceOfficerDashboard activeTab="forecast" />);

      await screen.findByRole('table');
      const cards = screen.getAllByText('N/A');
      expect(cards.length).toBeGreaterThanOrEqual(4);
      for (const card of cards) expect(card).toHaveClass('text-theme-text-muted');
    });
  });

  // Every section reports a figure an officer acts on, so a 200 whose body is
  // not its declared shape (a captive portal's HTML page) must reach the
  // section's own error message — not crash the hub through the ErrorBoundary,
  // and not render as zeros or an empty list.
  describe('a response that is not its declared shape', () => {
    const PORTAL_PAGE = '<html>Sign in to Wi-Fi</html>';

    it.each([
      ['annual-report', 'Failed to load annual compliance report', () => mockGetAnnualReport.mockResolvedValue({})],
      ['iso-readiness', 'Failed to load ISO readiness data', () => mockGetISOReadiness.mockResolvedValue({})],
      [
        'record-completeness',
        'Failed to load record completeness data',
        () => mockGetRecordCompleteness.mockResolvedValue(PORTAL_PAGE),
      ],
      ['attestations', 'Failed to load attestation history', () => mockGetAttestations.mockResolvedValue({})],
      ['forecast', 'Failed to load compliance forecast', () => mockGetComplianceForecast.mockResolvedValue({})],
      // The bare member list the endpoint returned before the averages moved
      // server-side: a stale API must reach the error, not an empty table.
      ['forecast', 'Failed to load compliance forecast', () => mockGetComplianceForecast.mockResolvedValue([])],
    ])('shows the %s error message', async (tab, message, malform) => {
      malform();
      renderWithRouter(<ComplianceOfficerDashboard activeTab={tab} />);

      expect(await screen.findByText(message)).toBeInTheDocument();
    });

    it('rejects an annual report missing one of the sections it renders', async () => {
      const { recertification_summary: _omitted, ...partial } = mockAnnualReport;
      mockGetAnnualReport.mockResolvedValue(partial);
      renderWithRouter(<ComplianceOfficerDashboard activeTab="annual-report" />);

      expect(await screen.findByText('Failed to load annual compliance report')).toBeInTheDocument();
    });
  });
});
