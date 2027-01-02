import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import userEvent from '@testing-library/user-event';
import IntegrationsPage from './IntegrationsPage';
import toast from 'react-hot-toast';
import { ConfirmProvider } from '../contexts/ConfirmContext';

// Mock the auth store
const mockCheckPermission = vi.fn().mockReturnValue(true);
vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({
    checkPermission: mockCheckPermission,
  }),
}));

// Mock the integrations service
const mockGetIntegrations = vi.fn();
const mockConnectIntegration = vi.fn();
const mockDisconnectIntegration = vi.fn();
const mockUpdateIntegration = vi.fn();
const mockTestConnection = vi.fn();
const mockSalesforcePullContacts = vi.fn();
const mockSalesforceReadiness = vi.fn();
const mockSalesforcePreviewMembers = vi.fn();
const SALESFORCE_SIGN_IN = 'https://login.salesforce.com/services/oauth2/authorize?state=signed';
const mockStartSalesforceConnect = vi.fn().mockResolvedValue(SALESFORCE_SIGN_IN);
const mockGetCalcomBookings = vi.fn();
const mockGetMcpStatus = vi.fn();
const mockCreateMcpKey = vi.fn();
const mockRevokeMcpKey = vi.fn();
const mockLinkExistingGoogleMembers = vi.fn();
const mockGetGoogleWorkspaceAttention = vi.fn().mockResolvedValue([]);
const mockGetIcalFeed = vi.fn();
const mockRotateIcalFeed = vi.fn();
const mockStartGoogleCalendarConnect = vi.fn();
const mockStartOutlookCalendarConnect = vi.fn();

vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('../services/api', () => ({
  integrationsService: {
    getIntegrations: (...args: unknown[]) => mockGetIntegrations(...args) as unknown,
    connectIntegration: (...args: unknown[]) => mockConnectIntegration(...args) as unknown,
    disconnectIntegration: (...args: unknown[]) => mockDisconnectIntegration(...args) as unknown,
    updateIntegration: (...args: unknown[]) => mockUpdateIntegration(...args) as unknown,
    testConnection: (...args: unknown[]) => mockTestConnection(...args) as unknown,
    salesforcePullContacts: (...args: unknown[]) => mockSalesforcePullContacts(...args) as unknown,
    salesforceReadiness: (...args: unknown[]) => mockSalesforceReadiness(...args) as unknown,
    salesforcePreviewMembers: (...args: unknown[]) => mockSalesforcePreviewMembers(...args) as unknown,
    startSalesforceConnect: (...args: unknown[]) => mockStartSalesforceConnect(...args) as unknown,
    getCalcomBookings: (...args: unknown[]) => mockGetCalcomBookings(...args) as unknown,
    getMcpStatus: (...args: unknown[]) => mockGetMcpStatus(...args) as unknown,
    createMcpKey: (...args: unknown[]) => mockCreateMcpKey(...args) as unknown,
    revokeMcpKey: (...args: unknown[]) => mockRevokeMcpKey(...args) as unknown,
    linkExistingGoogleMembers: (...args: unknown[]) => mockLinkExistingGoogleMembers(...args) as unknown,
    getGoogleWorkspaceAttention: (...args: unknown[]) => mockGetGoogleWorkspaceAttention(...args) as unknown,
    getIcalFeed: (...args: unknown[]) => mockGetIcalFeed(...args) as unknown,
    rotateIcalFeed: (...args: unknown[]) => mockRotateIcalFeed(...args) as unknown,
    startGoogleCalendarConnect: (...args: unknown[]) => mockStartGoogleCalendarConnect(...args) as unknown,
    startOutlookCalendarConnect: (...args: unknown[]) => mockStartOutlookCalendarConnect(...args) as unknown,
  },
}));

vi.mock('../utils/errorHandling', () => ({
  getErrorMessage: (_err: unknown, fallback: string) => fallback,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const renderPage = () =>
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <IntegrationsPage />
      </ConfirmProvider>
    </MemoryRouter>
  );

const mockIntegrations = [
  {
    id: 'int-1',
    organization_id: 'org-1',
    integration_type: 'slack',
    name: 'Slack',
    description: 'Send notifications to Slack',
    category: 'Messaging',
    status: 'available' as const,
    config: {},
    enabled: false,
    contains_phi: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'int-2',
    organization_id: 'org-1',
    integration_type: 'nws-weather',
    name: 'NWS Weather Alerts',
    description: 'Weather alerts for your station',
    category: 'Safety',
    status: 'available' as const,
    config: {},
    enabled: false,
    contains_phi: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'int-3',
    organization_id: 'org-1',
    integration_type: 'epcr-import',
    name: 'Generic ePCR Import',
    description: 'Import ePCR data via CSV or XML',
    category: 'EMS',
    status: 'connected' as const,
    config: {},
    enabled: true,
    contains_phi: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'int-4',
    organization_id: 'org-1',
    integration_type: 'imagetrend',
    name: 'ImageTrend',
    description: 'ImageTrend ePCR sync',
    category: 'EMS',
    status: 'coming_soon' as const,
    config: {},
    enabled: false,
    contains_phi: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const salesforceAvailable = {
  id: 'sf-1',
  organization_id: 'org-1',
  integration_type: 'salesforce',
  name: 'Salesforce',
  description: 'Sync contacts, donors, and events with Salesforce CRM',
  category: 'CRM',
  status: 'available' as const,
  config: {},
  enabled: false,
  contains_phi: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const salesforceConnected = { ...salesforceAvailable, status: 'connected' as const, enabled: true };

describe('IntegrationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetIntegrations.mockResolvedValue(mockIntegrations);
    mockCheckPermission.mockReturnValue(true);
  });

  it('renders integration cards after loading', async () => {
    renderPage();
    expect(await screen.findByText('Slack')).toBeInTheDocument();
    expect(screen.getByText('NWS Weather Alerts')).toBeInTheDocument();
    expect(screen.getByText('Generic ePCR Import')).toBeInTheDocument();
    expect(screen.getByText('ImageTrend')).toBeInTheDocument();
  });

  it('says the integrations could not be loaded instead of that none match', async () => {
    mockGetIntegrations.mockRejectedValueOnce(new Error('Server error'));
    renderPage();

    expect(await screen.findByText(/integrations could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No integrations match your search')).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Slack')).toBeInTheDocument();
  });

  it('does not call a failing integration connected', async () => {
    // The list reports each integration's run health; a green "Connected"
    // beside one whose syncs keep failing contradicted the detail page.
    const epcr = mockIntegrations.find((i) => i.id === 'int-3');
    const failing = { ...epcr, health: 'failing' };
    mockGetIntegrations.mockResolvedValue([failing]);
    renderPage();

    expect(await screen.findByText('Generic ePCR Import')).toBeInTheDocument();
    expect(screen.getByText('Failing')).toBeInTheDocument();
    expect(screen.queryByText('Connected')).not.toBeInTheDocument();
  });

  it('shows correct stats', async () => {
    renderPage();
    await screen.findByText('Slack');
    // 4 listed: 1 connected, 2 ready, 1 coming soon. A Coming Soon entry
    // cannot be used, so it is not counted as available.
    const stats = screen.getByRole('region', { name: 'Integration statistics' });
    expect(stats).toHaveTextContent(/^Available Integrations4Active1Ready to Set Up2$/);
  });

  describe('Historical Data Import', () => {
    beforeEach(() => {
      mockGetIntegrations.mockReset();
      mockGetIntegrations.mockResolvedValue(mockIntegrations);
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
    });

    it('is a card among the integrations, in name order, that opens the import', async () => {
      renderPage();
      const card = await screen.findByTestId('integration-card-historical-import');
      expect(within(card).getByRole('link', { name: 'Open Historical Data Import' })).toHaveAttribute(
        'href',
        '/integrations/historical-import'
      );
      // Nothing to connect, configure or check the health of.
      expect(within(card).queryByRole('button')).not.toBeInTheDocument();
      expect(within(card).getAllByRole('link')).toHaveLength(1);
      expect(screen.getAllByTestId(/^integration-card-/).map((el) => el.dataset['testid'])).toEqual([
        'integration-card-epcr-import',
        'integration-card-historical-import',
        'integration-card-imagetrend',
        'integration-card-nws-weather',
        'integration-card-slack',
      ]);
    });

    it('is found by its category and by search', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Data' }));
      expect(screen.getAllByTestId(/^integration-card-/)).toHaveLength(1);
      expect(screen.getByTestId('integration-card-historical-import')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'All' }));
      await user.type(screen.getByRole('textbox', { name: 'Search integrations' }), 'slack');
      expect(screen.queryByTestId('integration-card-historical-import')).not.toBeInTheDocument();
    });

    it('is left out for someone who cannot import', async () => {
      mockCheckPermission.mockImplementation((p: string) => p !== 'integrations.historical_import');
      renderPage();
      await screen.findByTestId('integration-card-slack');
      expect(screen.queryByText('Historical Data Import')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Data' })).not.toBeInTheDocument();
    });
  });

  it('labels the totals with wording that covers activations as well as connections', async () => {
    renderPage();
    await screen.findByText('Slack');
    // An activated feature is stored as `connected` like any other entry and
    // counted here, so this tile must not call the total a connection.
    const stats = screen.getByRole('region', { name: 'Integration statistics' });
    expect(within(stats).getByText('Active')).toBeInTheDocument();
    expect(within(stats).queryByText('Connected')).not.toBeInTheDocument();
    expect(within(stats).queryByText('Ready to Connect')).not.toBeInTheDocument();
  });

  it('shows category filter buttons including new categories', async () => {
    renderPage();
    await screen.findByText('Slack');
    const filterGroup = screen.getByRole('group', { name: 'Filter by category' });
    expect(within(filterGroup).getByText('All')).toBeInTheDocument();
    expect(within(filterGroup).getByText('Messaging')).toBeInTheDocument();
    expect(within(filterGroup).getByText('Safety')).toBeInTheDocument();
    expect(within(filterGroup).getByText('EMS')).toBeInTheDocument();
  });

  it('filters by category', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Slack');

    const filterGroup = screen.getByRole('group', { name: 'Filter by category' });
    await user.click(within(filterGroup).getByText('EMS'));
    expect(screen.getByText('Generic ePCR Import')).toBeInTheDocument();
    expect(screen.getByText('ImageTrend')).toBeInTheDocument();
    expect(screen.queryByText('Slack')).not.toBeInTheDocument();
  });

  it('filters by search query', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Slack');

    const searchInput = screen.getByPlaceholderText('Search integrations…');
    await user.type(searchInput, 'weather');
    expect(screen.getByText('NWS Weather Alerts')).toBeInTheDocument();
    expect(screen.queryByText('Slack')).not.toBeInTheDocument();
  });

  it('shows PHI badge for EMS integrations', async () => {
    renderPage();
    await screen.findByText('Slack');
    expect(screen.getByText('PHI')).toBeInTheDocument();
  });

  it('shows Coming Soon badge', async () => {
    renderPage();
    await screen.findByText('Slack');
    expect(screen.getByText('Coming Soon')).toBeInTheDocument();
  });

  it('shows Connected badge on connected integrations', async () => {
    renderPage();
    await screen.findByText('Slack');
    // The ePCR import card is connected — find its badge
    const epcrCard = screen.getByTestId('integration-card-epcr-import');
    expect(within(epcrCard).getByText('Connected')).toBeInTheDocument();
  });

  it('shows connect button for available integrations', async () => {
    renderPage();
    await screen.findByText('Slack');
    const connectButtons = screen.getAllByText('Connect');
    expect(connectButtons.length).toBeGreaterThanOrEqual(2);
  });

  it('shows test and disconnect buttons for connected integrations', async () => {
    renderPage();
    await screen.findByText('Slack');
    expect(screen.getByText('Test')).toBeInTheDocument();
    expect(screen.getByText('Disconnect')).toBeInTheDocument();
  });

  // W73: Disconnect acted on one tap, and the card's buttons read only
  // "Connect" / "Disconnect" whichever integration they belonged to.
  it('names each card button after its integration', async () => {
    renderPage();
    await screen.findByText('Slack');

    expect(screen.getByRole('button', { name: 'Connect Slack' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disconnect Generic ePCR Import' })).toBeInTheDocument();
  });

  it('asks before disconnecting, and keeps the connection when told to', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Slack');

    await user.click(screen.getByRole('button', { name: 'Disconnect Generic ePCR Import' }));
    expect(await screen.findByText(/stops working for the department/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep it connected' }));

    expect(mockDisconnectIntegration).not.toHaveBeenCalled();
  });

  it('disconnects once confirmed', async () => {
    const user = userEvent.setup();
    mockDisconnectIntegration.mockResolvedValue({});
    renderPage();
    await screen.findByText('Slack');

    await user.click(screen.getByRole('button', { name: 'Disconnect Generic ePCR Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect Generic ePCR Import?' });
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(mockDisconnectIntegration).toHaveBeenCalledWith('int-3'));
  });

  it('opens connect modal with config form for webhook type', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Slack');

    // Find the Slack card's Connect button
    const slackCard = screen.getByTestId('integration-card-slack');
    const connectBtn = within(slackCard).getByText('Connect');
    await user.click(connectBtn);

    expect(screen.getByText('Connect Slack')).toBeInTheDocument();
    // Tied to its field since W73.
    expect(screen.getByLabelText('Webhook URL')).toHaveAttribute('type', 'url');
  });

  it('connects a Generic Webhook with the events it should be sent', async () => {
    const user = userEvent.setup();
    const webhook = {
      ...(mockIntegrations[0] ?? {}),
      id: 'wh-1',
      integration_type: 'generic-webhook',
      name: 'Generic Webhooks',
      category: 'Automation',
    };
    mockGetIntegrations.mockResolvedValue([webhook]);
    mockConnectIntegration.mockResolvedValue({ ...webhook, status: 'connected', enabled: true });

    renderPage();
    await screen.findByText('Generic Webhooks');
    await user.click(within(screen.getByTestId('integration-card-generic-webhook')).getByText('Connect'));
    await user.type(screen.getByLabelText('Webhook URL'), 'https://hooks.example.org/in');
    await user.click(screen.getByRole('checkbox', { name: /A shift is created/ }));
    expect(screen.queryByRole('checkbox', { name: /training/i })).not.toBeInTheDocument();
    await user.click(screen.getByTestId('connect-submit'));

    expect(mockConnectIntegration).toHaveBeenCalledWith('wh-1', {
      url: 'https://hooks.example.org/in',
      secret: '',
      event_types: ['shift.created'],
    });
  });

  it('keeps the saved Generic Webhook address when Settings is saved with the box blank', async () => {
    const user = userEvent.setup();
    const webhook = {
      ...(mockIntegrations[0] ?? {}),
      id: 'wh-1',
      integration_type: 'generic-webhook',
      name: 'Generic Webhooks',
      category: 'Automation',
      status: 'connected',
      enabled: true,
      config: { event_types: ['shift.created'] },
    };
    mockGetIntegrations.mockResolvedValue([webhook]);
    mockUpdateIntegration.mockResolvedValue(webhook);

    renderPage();
    await screen.findByText('Generic Webhooks');
    await user.click(within(screen.getByTestId('integration-card-generic-webhook')).getByText('Settings'));

    const address = screen.getByLabelText('Webhook URL');
    expect(address).toHaveValue('');
    expect(address).toHaveAccessibleDescription(/Leave it blank to keep the saved address/);
    await user.click(screen.getByRole('checkbox', { name: /An event is created/ }));
    await user.click(screen.getByTestId('settings-submit'));

    expect(mockUpdateIntegration).toHaveBeenCalledWith('wh-1', {
      url: '',
      secret: '',
      event_types: ['shift.created', 'event.created'],
    });
  });

  describe('a Generic Webhook whose only event is no longer sent', () => {
    const reconnect = async (user: ReturnType<typeof userEvent.setup>) => {
      const webhook = {
        ...(mockIntegrations[0] ?? {}),
        id: 'wh-1',
        integration_type: 'generic-webhook',
        name: 'Generic Webhooks',
        category: 'Automation',
        config: { event_types: ['training.recorded'] },
      };
      mockGetIntegrations.mockResolvedValue([webhook]);
      mockConnectIntegration.mockReset();
      mockConnectIntegration.mockResolvedValue(webhook);
      renderPage();
      const card = await screen.findByTestId('integration-card-generic-webhook');
      await user.click(within(card).getByRole('button', { name: 'Connect Generic Webhooks' }));
      return screen.findByRole('dialog', { name: 'Connect Generic Webhooks' });
    };

    it('keeps sending nothing when only the address changes', async () => {
      const user = userEvent.setup();
      const dialog = await reconnect(user);
      expect(within(dialog).getByText(/it receives nothing/)).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText('Webhook URL'), 'https://new.example.org/in');
      await user.click(within(dialog).getByTestId('connect-submit'));
      expect(mockConnectIntegration).toHaveBeenCalledWith('wh-1', { url: 'https://new.example.org/in', secret: '' });
    });

    it('sends every event once that is chosen', async () => {
      const user = userEvent.setup();
      const dialog = await reconnect(user);
      await user.click(within(dialog).getByRole('button', { name: 'Send every event' }));
      await user.type(within(dialog).getByLabelText('Webhook URL'), 'https://new.example.org/in');
      await user.click(within(dialog).getByTestId('connect-submit'));
      expect(mockConnectIntegration).toHaveBeenCalledWith('wh-1', {
        url: 'https://new.example.org/in',
        secret: '',
        event_types: [],
      });
    });
  });

  it('shows how many calendar removals are pending without calling the card unhealthy', async () => {
    const calendar = {
      ...(mockIntegrations[0] ?? {}),
      id: 'cal-1',
      integration_type: 'google-calendar',
      name: 'Google Calendar',
      category: 'Calendar',
      status: 'connected',
      enabled: true,
      health: 'healthy',
      removals_pending: 2,
    };
    mockGetIntegrations.mockResolvedValue([
      calendar,
      { ...calendar, id: 'cal-2', integration_type: 'outlook', name: 'Outlook Calendar', removals_pending: 0 },
    ]);

    renderPage();

    const card = await screen.findByTestId('integration-card-google-calendar');
    expect(within(card).getByText('2 removals pending')).toBeInTheDocument();
    expect(screen.getAllByText(/removals? pending/)).toHaveLength(1);
  });

  it('connects NWS Weather Alerts with the channels the department chose', async () => {
    const user = userEvent.setup();
    mockConnectIntegration.mockResolvedValue({ ...mockIntegrations[1], status: 'connected', enabled: true });

    renderPage();
    await screen.findByText('NWS Weather Alerts');
    await user.click(within(screen.getByTestId('integration-card-nws-weather')).getByText('Connect'));
    await user.type(screen.getByLabelText('NWS Zone ID'), 'vaz054');
    await user.click(screen.getByRole('checkbox', { name: /Bell notice when an alert is issued/ }));
    await user.click(screen.getByRole('checkbox', { name: /Email when an alert is issued/ }));
    await user.click(screen.getByTestId('connect-submit'));

    expect(mockConnectIntegration).toHaveBeenCalledWith('int-2', {
      zone_id: 'VAZ054',
      notify_banner: true,
      notify_bell: false,
      notify_email: true,
    });
  });

  it('hides manage buttons when user lacks permission', async () => {
    mockCheckPermission.mockReturnValue(false);
    renderPage();
    await screen.findByText('Slack');

    expect(screen.queryByText('Connect')).not.toBeInTheDocument();
    expect(screen.queryByText('Disconnect')).not.toBeInTheDocument();
    expect(screen.queryByText('Test')).not.toBeInTheDocument();
  });

  it('shows empty state when no integrations match', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Slack');

    const searchInput = screen.getByPlaceholderText('Search integrations…');
    await user.type(searchInput, 'nonexistent-integration-xyz');
    expect(screen.getByText('No integrations match your search')).toBeInTheDocument();
  });

  describe('Salesforce', () => {
    it('connect modal offers OAuth connect and contact-matching options', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceAvailable]);
      renderPage();
      await screen.findByText('Salesforce');

      const card = screen.getByTestId('integration-card-salesforce');
      await user.click(within(card).getByText('Connect'));

      expect(screen.getByText('Connect Salesforce')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Connect with Salesforce/i })).toBeInTheDocument();
      expect(screen.getByLabelText('Contact Matching')).toBeInTheDocument();
    });

    it('OAuth button persists config then hands off to Salesforce', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceAvailable]);
      mockUpdateIntegration.mockResolvedValue(salesforceConnected);
      // Stub navigation so assigning window.location.href does not throw in jsdom.
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: { ...originalLocation, href: '' },
      });

      try {
        renderPage();
        await screen.findByText('Salesforce');
        const card = screen.getByTestId('integration-card-salesforce');
        await user.click(within(card).getByText('Connect'));

        await user.type(screen.getByLabelText('Salesforce Instance URL'), 'https://acme.my.salesforce.com');
        await user.click(screen.getByRole('button', { name: /Connect with Salesforce/i }));

        expect(mockUpdateIntegration).toHaveBeenCalledWith(
          'sf-1',
          expect.objectContaining({
            instance_url: 'https://acme.my.salesforce.com',
            match_strategy: 'email',
            graceful_fields: true,
          })
        );
        // The browser was handed off to Salesforce's own sign-in page.
        await waitFor(() => expect(window.location.href).toBe(SALESFORCE_SIGN_IN));
      } finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          writable: true,
          value: originalLocation,
        });
      }
    });

    // Owner decision, 2026-11-16: Settings cannot move the integration to
    // another org. A stored refresh token belongs to one org, and Salesforce's
    // token reply puts the old instance URL back at the next sync.
    const salesforceConfigured = {
      ...salesforceConnected,
      config: {
        instance_url: 'https://oakvillefd.my.salesforce.com',
        environment: 'sandbox',
        sync_direction: 'both',
        match_strategy: 'email_lastname',
        graceful_fields: false,
        auto_sync_enabled: true,
      },
    };

    it('opens Settings prefilled, with the org locked, and saves the rest', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConfigured]);
      mockUpdateIntegration.mockResolvedValue(salesforceConfigured);

      renderPage();
      const card = await screen.findByTestId('integration-card-salesforce');
      await user.click(within(card).getByRole('button', { name: 'Salesforce settings' }));
      const dialog = await screen.findByRole('dialog', { name: 'Salesforce settings' });

      const instanceUrl = within(dialog).getByLabelText('Salesforce Instance URL');
      expect(instanceUrl).toHaveValue('https://oakvillefd.my.salesforce.com');
      expect(instanceUrl).toHaveAttribute('readonly');
      expect(within(dialog).getByLabelText('Environment')).toHaveValue('sandbox');
      expect(within(dialog).getByLabelText('Environment')).toBeDisabled();
      expect(within(dialog).getByLabelText('Contact Matching')).toHaveValue('email_lastname');
      expect(within(dialog).getByLabelText('Sync Direction')).toHaveValue('both');
      expect(within(dialog).getByRole('checkbox', { name: /Skip custom fields/ })).not.toBeChecked();
      expect(within(dialog).getByRole('checkbox', { name: /Sync automatically/ })).toBeChecked();
      expect(within(dialog).getByLabelText('Refresh Token')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the current token'
      );
      expect(dialog).toHaveTextContent('To move to another Salesforce org, disconnect and connect again.');
      expect(dialog).toHaveTextContent(
        'Saved settings apply from the next sync. The connected org does not change: to move to another org, disconnect and connect again.'
      );

      await user.selectOptions(within(dialog).getByLabelText('Sync Direction'), 'push');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('sf-1', {
        instance_url: undefined,
        environment: undefined,
        client_id: undefined,
        client_secret: undefined,
        refresh_token: undefined,
        sync_direction: 'push',
        match_strategy: 'email_lastname',
        graceful_fields: false,
        auto_sync_enabled: true,
      });
      expect(mockConnectIntegration).not.toHaveBeenCalled();
    });

    it('reconnecting keeps the stored sync settings rather than the defaults', async () => {
      const user = userEvent.setup();
      // Disconnect keeps the public config, so a reconnect starts from it.
      mockGetIntegrations.mockResolvedValue([{ ...salesforceConfigured, status: 'available', enabled: false }]);

      renderPage();
      const card = await screen.findByTestId('integration-card-salesforce');
      await user.click(within(card).getByText('Connect'));

      expect(screen.getByLabelText('Salesforce Instance URL')).toHaveValue('https://oakvillefd.my.salesforce.com');
      expect(screen.getByLabelText('Salesforce Instance URL')).not.toHaveAttribute('readonly');
      expect(screen.getByLabelText('Environment')).toHaveValue('sandbox');
      expect(screen.getByLabelText('Environment')).toBeEnabled();
      expect(screen.getByLabelText('Sync Direction')).toHaveValue('both');
      expect(screen.getByRole('checkbox', { name: /Sync automatically/ })).toBeChecked();
    });

    it('asks for the Client Secret when Settings replaces the Client ID', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConfigured]);
      mockUpdateIntegration.mockReset();
      mockUpdateIntegration.mockResolvedValue(salesforceConfigured);
      vi.mocked(toast.error).mockClear();

      renderPage();
      const card = await screen.findByTestId('integration-card-salesforce');
      await user.click(within(card).getByRole('button', { name: 'Salesforce settings' }));
      const dialog = await screen.findByRole('dialog', { name: 'Salesforce settings' });
      const mismatch = 'Enter the Client Secret of the new Connected App. The saved secret belongs to the current one.';

      await user.type(within(dialog).getByLabelText('Connected App Client ID'), '3MVG9newapp');
      await user.click(screen.getByTestId('settings-submit'));
      expect(toast.error).toHaveBeenCalledWith(mismatch);

      vi.mocked(toast.error).mockClear();
      await user.click(within(dialog).getByRole('button', { name: 'Re-authorize with Salesforce' }));
      expect(toast.error).toHaveBeenCalledWith(mismatch);
      expect(mockUpdateIntegration).not.toHaveBeenCalled();

      await user.type(within(dialog).getByLabelText('Client Secret'), 'newapp-secret');
      await user.click(screen.getByTestId('settings-submit'));
      expect(mockUpdateIntegration).toHaveBeenCalledWith(
        'sf-1',
        expect.objectContaining({ client_id: '3MVG9newapp', client_secret: 'newapp-secret' })
      );
    });

    it('lets Settings replace the Client Secret on its own', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConfigured]);
      mockUpdateIntegration.mockReset();
      mockUpdateIntegration.mockResolvedValue(salesforceConfigured);

      renderPage();
      const card = await screen.findByTestId('integration-card-salesforce');
      await user.click(within(card).getByRole('button', { name: 'Salesforce settings' }));
      const dialog = await screen.findByRole('dialog', { name: 'Salesforce settings' });

      await user.type(within(dialog).getByLabelText('Client Secret'), 'rotated-secret');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith(
        'sf-1',
        expect.objectContaining({ client_id: undefined, client_secret: 'rotated-secret' })
      );
    });

    it('stays on the screen and says why when the sign-in cannot start', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceAvailable]);
      mockUpdateIntegration.mockResolvedValue(salesforceConnected);
      mockStartSalesforceConnect.mockRejectedValueOnce(new Error('No Salesforce Connected App is configured.'));
      const before = window.location.href;

      renderPage();
      const card = await screen.findByTestId('integration-card-salesforce');
      await user.click(within(card).getByText('Connect'));
      await user.type(screen.getByLabelText('Salesforce Instance URL'), 'https://acme.my.salesforce.com');
      const button = screen.getByRole('button', { name: /Connect with Salesforce/i });
      await user.click(button);

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to start Salesforce connection'));
      expect(window.location.href).toBe(before);
      expect(button).toBeEnabled();
    });

    it('re-authorizes from Settings without moving the org', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConfigured]);
      mockUpdateIntegration.mockResolvedValue(salesforceConfigured);
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: { ...originalLocation, href: '' },
      });

      try {
        renderPage();
        const card = await screen.findByTestId('integration-card-salesforce');
        await user.click(within(card).getByRole('button', { name: 'Salesforce settings' }));
        const dialog = await screen.findByRole('dialog', { name: 'Salesforce settings' });

        expect(within(dialog).queryByRole('button', { name: /Connect with Salesforce/i })).not.toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: 'Re-authorize with Salesforce' }));

        expect(mockUpdateIntegration).toHaveBeenCalledWith(
          'sf-1',
          expect.objectContaining({ instance_url: undefined, environment: undefined, sync_direction: 'both' })
        );
        await waitFor(() => expect(window.location.href).toBe(SALESFORCE_SIGN_IN));
      } finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          writable: true,
          value: originalLocation,
        });
      }
    });

    it('readiness check renders missing external-ID fields', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConnected]);
      mockSalesforceReadiness.mockResolvedValue({
        connected: true,
        ready: false,
        external_id_fields_ready: false,
        objects: {
          Contact: { accessible: true, missing_fields: ['Logbook_Member_ID__c'], error: null },
          Event: { accessible: true, missing_fields: [], error: null },
          Task: { accessible: true, missing_fields: [], error: null },
        },
      });

      renderPage();
      await screen.findByText('Salesforce');
      await user.click(screen.getByText('Sync'));
      await user.click(screen.getByText('Check readiness'));

      expect(await screen.findByText(/setup needed for duplicate-free sync/i)).toBeInTheDocument();
      expect(screen.getByText(/Logbook_Member_ID__c/)).toBeInTheDocument();
    });

    // run_salesforce_sync pulls Contacts on Pull and Bidirectional too, not
    // only pushes; the note once described the push half alone.
    it('says what automatic sync does in each direction', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConnected]);

      renderPage();
      await screen.findByText('Salesforce');
      await user.click(screen.getByText('Sync'));

      expect(
        screen.getByText(
          'With automatic sync on, a sync also runs every 30 minutes in the sync direction: “Push” sends members, training and events, “Pull” applies Contacts changed since the last sync to members, and “Bidirectional” does both.'
        )
      ).toBeInTheDocument();
    });

    it('preview shows create vs matched counts without writing', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([salesforceConnected]);
      mockSalesforcePreviewMembers.mockResolvedValue({
        success: true,
        total: 3,
        would_create: 1,
        would_update: 0,
        would_adopt: 1,
        skipped: 1,
      });

      renderPage();
      await screen.findByText('Salesforce');
      await user.click(screen.getByText('Sync'));
      await user.click(screen.getByText('Preview member sync'));

      expect(await screen.findByText(/Member sync preview \(3 members\)/i)).toBeInTheDocument();
      expect(screen.getByText('matched existing')).toBeInTheDocument();
    });

    // INT-11: the backend switches to client credentials on an explicit ""
    // refresh token; a blank form field is omitted and so could never send it.
    describe('Switch to Client Credentials', () => {
      beforeEach(() => {
        mockUpdateIntegration.mockReset();
        mockUpdateIntegration.mockResolvedValue(salesforceConnected);
        mockGetIntegrations.mockReset();
        mockGetIntegrations.mockResolvedValue([salesforceConnected]);
      });

      it('sends only an explicit empty refresh token once confirmed', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText('Salesforce');
        await user.click(screen.getByText('Sync'));
        await user.click(screen.getByRole('button', { name: 'Switch to Client Credentials' }));

        expect(await screen.findByText('Switch Salesforce to client credentials?')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Switch to client credentials' }));

        await waitFor(() => {
          expect(mockUpdateIntegration).toHaveBeenCalledWith('sf-1', { refresh_token: '' });
        });
        expect(mockUpdateIntegration).toHaveBeenCalledTimes(1);
      });

      it('changes nothing when the officer keeps the current connection', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText('Salesforce');
        await user.click(screen.getByText('Sync'));
        await user.click(screen.getByRole('button', { name: 'Switch to Client Credentials' }));
        await user.click(await screen.findByRole('button', { name: 'Keep the current connection' }));

        await waitFor(() => {
          expect(screen.queryByText('Switch Salesforce to client credentials?')).not.toBeInTheDocument();
        });
        expect(mockUpdateIntegration).not.toHaveBeenCalled();
      });
    });
  });

  describe('Documenso and Cal.com', () => {
    const documensoAvailable = {
      id: 'doc-1',
      organization_id: 'org-1',
      integration_type: 'documenso',
      name: 'Documenso',
      description: 'Send documents for electronic signature',
      category: 'Documents',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const calcomAvailable = {
      ...documensoAvailable,
      id: 'cal-1',
      integration_type: 'calcom',
      name: 'Cal.com',
      description: 'Pull scheduled bookings from Cal.com',
      category: 'Scheduling',
    };

    it('connects Documenso with the entered API token', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([documensoAvailable]);
      mockConnectIntegration.mockResolvedValue({ ...documensoAvailable, status: 'connected', enabled: true });

      renderPage();
      await screen.findByText('Documenso');
      const card = screen.getByTestId('integration-card-documenso');
      await user.click(within(card).getByText('Connect'));

      await user.type(screen.getByLabelText('API Token'), 'api_secret123');
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('doc-1', {
        api_base_url: undefined,
        api_token: 'api_secret123',
        webhook_secret: undefined,
      });
    });

    it('connects Cal.com with the entered API key and optional base URL', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([calcomAvailable]);
      mockConnectIntegration.mockResolvedValue({ ...calcomAvailable, status: 'connected', enabled: true });

      renderPage();
      await screen.findByText('Cal.com');
      const card = screen.getByTestId('integration-card-calcom');
      await user.click(within(card).getByText('Connect'));

      await user.type(screen.getByLabelText('API Key'), 'cal_key456');
      await user.type(screen.getByLabelText('API Base URL (optional)'), 'https://cal.example.com/api/v1');
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('cal-1', {
        api_base_url: 'https://cal.example.com/api/v1',
        api_key: 'cal_key456',
        webhook_secret: undefined,
      });
    });

    it('loads and lists Cal.com bookings when the Bookings panel opens', async () => {
      const user = userEvent.setup();
      const calcomConnected = { ...calcomAvailable, status: 'connected' as const, enabled: true };
      mockGetIntegrations.mockResolvedValue([calcomConnected]);
      mockGetCalcomBookings.mockResolvedValue([
        {
          external_id: 'bk-1',
          title: 'Interview: J. Doe',
          description: '',
          location: 'Station 1',
          start_time: '2026-05-01T14:00:00Z',
          end_time: '2026-05-01T14:30:00Z',
          status: 'accepted',
          attendee_emails: ['jane@example.com'],
        },
      ]);

      renderPage();
      await screen.findByText('Cal.com');
      await user.click(screen.getByText('Bookings'));

      expect(await screen.findByText('Interview: J. Doe')).toBeInTheDocument();
      expect(screen.getByText('jane@example.com')).toBeInTheDocument();
    });

    it('says the bookings could not be loaded, and asks again on the next open', async () => {
      const user = userEvent.setup();
      const calcomConnected = { ...calcomAvailable, status: 'connected' as const, enabled: true };
      mockGetIntegrations.mockResolvedValue([calcomConnected]);
      mockGetCalcomBookings.mockReset();
      mockGetCalcomBookings.mockRejectedValueOnce(new Error('Server error')).mockResolvedValue([]);

      renderPage();
      await screen.findByText('Cal.com');
      await user.click(screen.getByText('Bookings'));

      expect(await screen.findByText(/bookings could not be loaded/i)).toBeInTheDocument();
      expect(screen.queryByText('No upcoming bookings')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Close' }));
      await user.click(screen.getByText('Bookings'));
      expect(await screen.findByText('No upcoming bookings')).toBeInTheDocument();
      expect(mockGetCalcomBookings).toHaveBeenCalledTimes(2);
    });

    it('shows an empty state when there are no Cal.com bookings', async () => {
      const user = userEvent.setup();
      const calcomConnected = { ...calcomAvailable, status: 'connected' as const, enabled: true };
      mockGetIntegrations.mockResolvedValue([calcomConnected]);
      mockGetCalcomBookings.mockResolvedValue([]);

      renderPage();
      await screen.findByText('Cal.com');
      await user.click(screen.getByText('Bookings'));

      expect(await screen.findByText('No upcoming bookings')).toBeInTheDocument();
    });
  });

  describe('MySQL Database', () => {
    const mysql = {
      id: 'my-1',
      organization_id: 'org-1',
      integration_type: 'mysql-database',
      name: 'MySQL Database',
      description: "Look inside another application's MySQL database",
      category: 'Data',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    it('connects with the strictest encryption unless another is chosen', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mysql]);
      mockConnectIntegration.mockResolvedValue({ ...mysql, status: 'connected', enabled: true });

      renderPage();
      const card = await screen.findByTestId('integration-card-mysql-database');
      await user.click(within(card).getByText('Connect'));
      await user.type(screen.getByLabelText('Server address'), 'db.example.org');
      await user.type(screen.getByLabelText('Database name'), 'rescue_app');
      await user.type(screen.getByLabelText('Username'), 'reader');
      await user.type(screen.getByLabelText('Password'), 'long one');
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('my-1', {
        host: 'db.example.org',
        port: '3306',
        database: 'rescue_app',
        username: 'reader',
        password: 'long one',
        tls_mode: 'verify',
        ca_certificate: '',
      });
    });

    it('will not save a new server address without its password', async () => {
      const user = userEvent.setup();
      const connected = {
        ...mysql,
        status: 'connected' as const,
        enabled: true,
        config: { host: 'db.example.org', port: 3306, database: 'rescue_app', username: 'reader', tls_mode: 'verify' },
      };
      mockGetIntegrations.mockResolvedValue([connected]);
      mockUpdateIntegration.mockResolvedValue(connected);

      renderPage();
      const card = await screen.findByTestId('integration-card-mysql-database');
      await user.click(within(card).getByRole('button', { name: 'MySQL Database settings' }));
      const host = screen.getByLabelText('Server address');
      expect(host).toHaveValue('db.example.org');
      await user.clear(host);
      await user.type(host, 'new.example.org');
      await user.click(screen.getByTestId('settings-submit'));
      expect(mockUpdateIntegration).not.toHaveBeenCalled();

      await user.type(screen.getByLabelText('Password'), 'typed again');
      await user.click(screen.getByTestId('settings-submit'));
      expect(mockUpdateIntegration).toHaveBeenCalledWith(
        'my-1',
        expect.objectContaining({ host: 'new.example.org', password: 'typed again' })
      );
    });
  });

  // These forms open only from Connect, on a card that is not connected, and a
  // stored secret is never sent back. So a placeholder claiming a key is
  // already stored was false on every first connection.
  describe('Zeffy and PayPal connect wording', () => {
    const zeffyAvailable = {
      id: 'zef-1',
      organization_id: 'org-1',
      integration_type: 'zeffy',
      name: 'Zeffy',
      description: 'Read donations, event tickets and memberships sold through Zeffy',
      category: 'Payments',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const paypalAvailable = {
      ...zeffyAvailable,
      id: 'pp-1',
      integration_type: 'paypal',
      name: 'PayPal',
      description: 'Reconcile store payments',
    };

    it('does not tell a first Zeffy connection that a key is already stored', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([zeffyAvailable]);
      mockConnectIntegration.mockResolvedValue({ ...zeffyAvailable, status: 'connected', enabled: true });

      renderPage();
      const card = await screen.findByTestId('integration-card-zeffy');
      await user.click(within(card).getByText('Connect'));

      const apiKey = screen.getByLabelText('API Key');
      expect(apiKey).toHaveAttribute('placeholder', 'Paste the key from Zeffy');
      expect(
        screen.getByText(/When connecting again after a disconnect, leave it blank to keep the saved key\./)
      ).toBeInTheDocument();

      // A blank box is left out of the request, which is what keeps the saved
      // key on a reconnection.
      await user.click(screen.getByTestId('connect-submit'));
      expect(mockConnectIntegration).toHaveBeenCalledWith('zef-1', {
        api_key: undefined,
        webhook_secret: undefined,
      });
    });

    it('opens Settings on a connected Zeffy card and saves only what was typed', async () => {
      const user = userEvent.setup();
      const zeffyConnected = { ...zeffyAvailable, status: 'connected' as const, enabled: true };
      mockGetIntegrations.mockResolvedValue([zeffyConnected]);
      mockUpdateIntegration.mockResolvedValue(zeffyConnected);

      renderPage();
      const card = await screen.findByTestId('integration-card-zeffy');
      await user.click(within(card).getByRole('button', { name: 'Zeffy settings' }));

      const dialog = await screen.findByRole('dialog', { name: 'Zeffy settings' });
      // A connected Zeffy always holds a key: it cannot connect without one.
      expect(within(dialog).getByLabelText('API Key')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the current key'
      );
      expect(dialog).toHaveTextContent('Leave it blank to keep the saved secret, if one was entered.');
      expect(dialog).toHaveTextContent(
        'A new key or signing secret is used from the next sync or webhook message. Linked campaigns and the webhook address do not change.'
      );

      await user.type(within(dialog).getByLabelText('Webhook Signing Secret (optional)'), 'whsec_new');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('zef-1', {
        api_key: undefined,
        webhook_secret: 'whsec_new',
      });
      expect(mockConnectIntegration).not.toHaveBeenCalled();
    });

    it('opens Settings on a connected PayPal card, prefilled, and saves only what was typed', async () => {
      const user = userEvent.setup();
      const paypalConnected = {
        ...paypalAvailable,
        status: 'connected' as const,
        enabled: true,
        config: {
          environment: 'live',
          webhook_id: 'WH-LIVE',
          auto_apply_payments: true,
          paypal_me_url: 'https://paypal.me/oakvillefd',
          account_email: 'treasurer@oakvillefd.org',
        },
      };
      mockGetIntegrations.mockResolvedValue([paypalConnected]);
      mockUpdateIntegration.mockResolvedValue(paypalConnected);

      renderPage();
      const card = await screen.findByTestId('integration-card-paypal');
      await user.click(within(card).getByRole('button', { name: 'PayPal settings' }));

      const dialog = await screen.findByRole('dialog', { name: 'PayPal settings' });
      // PayPal cannot connect without both credentials, so a pair is stored.
      expect(within(dialog).getByLabelText('Client ID')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the current ID'
      );
      expect(within(dialog).getByLabelText('Client Secret')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the current secret'
      );
      expect(within(dialog).getByLabelText('Environment')).toHaveValue('live');
      expect(within(dialog).getByLabelText('Webhook ID')).toHaveValue('WH-LIVE');
      expect(within(dialog).getByLabelText('PayPal.Me link (optional)')).toHaveValue('https://paypal.me/oakvillefd');
      expect(within(dialog).getByLabelText('Account email (optional)')).toHaveValue('treasurer@oakvillefd.org');
      expect(dialog).toHaveTextContent('Changing it needs the Client ID and Client Secret of that environment’s app.');
      expect(dialog).toHaveTextContent(
        'Saved settings apply to the next payment PayPal reports. The webhook address does not change.'
      );

      const webhookId = within(dialog).getByLabelText('Webhook ID');
      await user.clear(webhookId);
      await user.type(webhookId, 'WH-NEW');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('pp-1', {
        environment: 'live',
        client_id: undefined,
        client_secret: undefined,
        webhook_id: 'WH-NEW',
        auto_apply_payments: true,
        paypal_me_url: 'https://paypal.me/oakvillefd',
        account_email: 'treasurer@oakvillefd.org',
      });
      expect(mockConnectIntegration).not.toHaveBeenCalled();
    });

    it('does not tell a first PayPal connection that a secret is already stored', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([paypalAvailable]);

      renderPage();
      const card = await screen.findByTestId('integration-card-paypal');
      await user.click(within(card).getByText('Connect'));

      expect(screen.getByLabelText('Client Secret')).toHaveAttribute('placeholder', 'From your PayPal REST app');
      expect(
        screen.getByText(/When connecting again after a disconnect, leave it blank to keep the saved secret\./)
      ).toBeInTheDocument();
    });
  });

  // Cal.com cannot connect without an API key, and a stored key is never sent
  // back, so Settings states that a blank box keeps it. The key belongs to the
  // host it was entered for: the API refuses to move it to a new base URL.
  describe('Cal.com settings', () => {
    const calcomConnected = {
      id: 'cal-1',
      organization_id: 'org-1',
      integration_type: 'calcom',
      name: 'Cal.com',
      description: 'Pull scheduled bookings from Cal.com',
      category: 'Scheduling',
      status: 'connected' as const,
      config: { api_base_url: 'https://cal.oakvillefd.org/api/v1' },
      enabled: true,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    beforeEach(() => {
      mockGetIntegrations.mockReset();
      mockUpdateIntegration.mockReset();
      mockGetIntegrations.mockResolvedValue([calcomConnected]);
      mockUpdateIntegration.mockResolvedValue(calcomConnected);
      vi.mocked(toast.error).mockClear();
    });

    const reconnect = async (user: ReturnType<typeof userEvent.setup>) => {
      renderPage();
      const card = await screen.findByTestId('integration-card-calcom');
      await user.click(within(card).getByRole('button', { name: 'Cal.com settings' }));
      return screen.findByRole('dialog', { name: 'Cal.com settings' });
    };

    it('opens prefilled and saves only what was typed', async () => {
      const user = userEvent.setup();
      const dialog = await reconnect(user);

      expect(within(dialog).getByLabelText('API Key')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the current key'
      );
      expect(within(dialog).getByLabelText('API Base URL (optional)')).toHaveValue('https://cal.oakvillefd.org/api/v1');
      expect(dialog).toHaveTextContent('Changing it needs the API key for the new address in the same save.');
      expect(dialog).toHaveTextContent('Leave it blank to keep the saved secret, if one was entered.');
      expect(dialog).toHaveTextContent(
        'A new key or base URL is used from the next booking lookup, and a new webhook secret from the next message Cal.com sends. The webhook address does not change.'
      );

      await user.type(within(dialog).getByLabelText('Webhook Secret (optional)'), 'cal-secret');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('cal-1', {
        api_base_url: 'https://cal.oakvillefd.org/api/v1',
        api_key: undefined,
        webhook_secret: 'cal-secret',
      });
      expect(mockConnectIntegration).not.toHaveBeenCalled();
    });

    it('asks for the key before moving to a new base URL', async () => {
      const user = userEvent.setup();
      const dialog = await reconnect(user);
      const baseUrl = within(dialog).getByLabelText('API Base URL (optional)');
      await user.clear(baseUrl);
      await user.type(baseUrl, 'https://api.cal.com/v1');

      await user.click(screen.getByTestId('settings-submit'));

      expect(toast.error).toHaveBeenCalledWith(
        'Enter the API key for the new base URL. The saved key belongs to the current one.'
      );
      expect(mockUpdateIntegration).not.toHaveBeenCalled();

      await user.type(within(dialog).getByLabelText('API Key'), 'cal_live_new');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('cal-1', {
        api_base_url: 'https://api.cal.com/v1',
        api_key: 'cal_live_new',
        webhook_secret: undefined,
      });
    });
  });

  // Documenso, like Cal.com, cannot connect without its credential, never
  // sends it back, and binds it to the host it was made on.
  describe('Documenso settings', () => {
    const documensoConnected = {
      id: 'doc-1',
      organization_id: 'org-1',
      integration_type: 'documenso',
      name: 'Documenso',
      description: 'Send documents for electronic signature',
      category: 'Documents',
      status: 'connected' as const,
      config: { api_base_url: 'https://sign.oakvillefd.org/api/v1' },
      enabled: true,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    beforeEach(() => {
      mockGetIntegrations.mockReset();
      mockUpdateIntegration.mockReset();
      mockGetIntegrations.mockResolvedValue([documensoConnected]);
      mockUpdateIntegration.mockResolvedValue(documensoConnected);
      vi.mocked(toast.error).mockClear();
    });

    const reconnect = async (user: ReturnType<typeof userEvent.setup>) => {
      renderPage();
      const card = await screen.findByTestId('integration-card-documenso');
      await user.click(within(card).getByRole('button', { name: 'Documenso settings' }));
      return screen.findByRole('dialog', { name: 'Documenso settings' });
    };

    it('opens prefilled and saves only what was typed', async () => {
      const user = userEvent.setup();
      const dialog = await reconnect(user);

      expect(within(dialog).getByLabelText('API Token')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the current token'
      );
      expect(within(dialog).getByLabelText('API Base URL (optional)')).toHaveValue(
        'https://sign.oakvillefd.org/api/v1'
      );
      expect(dialog).toHaveTextContent('Changing it needs the API token for the new address in the same save.');
      expect(dialog).toHaveTextContent('Leave it blank to keep the saved secret, if one was entered.');
      expect(dialog).toHaveTextContent(
        'A new token or base URL is used from the next request to Documenso, and a new webhook secret from the next message Documenso sends. The webhook address does not change.'
      );

      await user.type(within(dialog).getByLabelText('Webhook Secret (optional)'), 'doc-secret');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('doc-1', {
        api_base_url: 'https://sign.oakvillefd.org/api/v1',
        api_token: undefined,
        webhook_secret: 'doc-secret',
      });
      expect(mockConnectIntegration).not.toHaveBeenCalled();
    });

    it('asks for the token before moving to a new base URL', async () => {
      const user = userEvent.setup();
      const dialog = await reconnect(user);
      const baseUrl = within(dialog).getByLabelText('API Base URL (optional)');
      await user.clear(baseUrl);
      await user.type(baseUrl, 'https://app.documenso.com/api/v1');

      await user.click(screen.getByTestId('settings-submit'));

      expect(toast.error).toHaveBeenCalledWith(
        'Enter the API token for the new base URL. The saved token belongs to the current one.'
      );
      expect(mockUpdateIntegration).not.toHaveBeenCalled();

      await user.type(within(dialog).getByLabelText('API Token'), 'api_cloud_new');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('doc-1', {
        api_base_url: 'https://app.documenso.com/api/v1',
        api_token: 'api_cloud_new',
        webhook_secret: undefined,
      });
    });
  });

  describe('NFC ID Cards (activation, not connection)', () => {
    const nfcAvailable = {
      id: 'nfc-1',
      organization_id: 'org-1',
      integration_type: 'nfc-id-cards',
      name: 'NFC ID Cards',
      description: 'Issue member ID cards carrying an NFC tag',
      category: 'Access Control',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const nfcActive = { ...nfcAvailable, status: 'connected' as const, enabled: true };

    it('offers Activate rather than Connect on an inactive card', async () => {
      mockGetIntegrations.mockResolvedValue([nfcAvailable]);

      renderPage();
      await screen.findByText('NFC ID Cards');
      const card = screen.getByTestId('integration-card-nfc-id-cards');

      expect(within(card).getByText('Activate')).toBeInTheDocument();
      expect(within(card).queryByText('Connect')).not.toBeInTheDocument();
    });

    it('titles the dialog Activate and labels its submit button to match', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([nfcAvailable]);
      mockConnectIntegration.mockResolvedValue(nfcActive);

      renderPage();
      await screen.findByText('NFC ID Cards');
      await user.click(within(screen.getByTestId('integration-card-nfc-id-cards')).getByText('Activate'));

      // Announced as a dialog, named by its heading: it had neither, so a
      // screen reader read the page behind as live (workflow review W14).
      expect(screen.getByRole('dialog', { name: 'Activate NFC ID Cards' })).toBeInTheDocument();
      expect(screen.getByTestId('connect-submit')).toHaveTextContent('Activate');

      await user.click(screen.getByTestId('connect-submit'));
      expect(mockConnectIntegration).toHaveBeenCalledWith('nfc-1', {});
    });

    it('reads Active and Deactivate once it is on, with no Test button', async () => {
      mockGetIntegrations.mockResolvedValue([nfcActive]);

      renderPage();
      await screen.findByText('NFC ID Cards');
      const card = screen.getByTestId('integration-card-nfc-id-cards');

      expect(within(card).getByText('Active')).toBeInTheDocument();
      expect(within(card).getByText('Deactivate')).toBeInTheDocument();
      // The backend has no connection test for a feature switch — offering one
      // only ever produced an error toast.
      expect(within(card).queryByText('Test')).not.toBeInTheDocument();
      expect(within(card).queryByText('Connected')).not.toBeInTheDocument();
    });
  });

  describe('Calendar cards', () => {
    const calendarRow = (
      integration_type: string,
      name: string,
      status: 'available' | 'connected' | 'coming_soon'
    ) => ({
      id: `${integration_type}-1`,
      organization_id: 'org-1',
      integration_type,
      name,
      description: `${name} description`,
      category: 'Calendar',
      status,
      config: {},
      enabled: status === 'connected',
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    const firstPath = '/api/public/v1/calendar/org/first-token.ics';
    const secondPath = '/api/public/v1/calendar/org/second-token.ics';

    beforeEach(() => {
      mockGetIcalFeed.mockReset();
      mockGetIcalFeed.mockResolvedValue({ token: 'first-token', feed_path: firstPath });
      mockRotateIcalFeed.mockReset();
      mockRotateIcalFeed.mockResolvedValue({ token: 'second-token', feed_path: secondPath });
    });

    it('describes Google and Outlook as one-way publishing, not two-way or contact sync', async () => {
      mockGetIntegrations.mockResolvedValue([
        calendarRow('google-calendar', 'Google Calendar', 'coming_soon'),
        calendarRow('outlook', 'Microsoft Outlook', 'coming_soon'),
      ]);

      renderPage();
      await screen.findByText('Google Calendar');
      for (const type of ['google-calendar', 'outlook']) {
        const card = screen.getByTestId(`integration-card-${type}`);
        expect(within(card).getByText('One-way publishing')).toBeInTheDocument();
        expect(within(card).getByText('Coming Soon')).toBeInTheDocument();
        expect(within(card).queryByText('Connect')).not.toBeInTheDocument();
        expect(within(card).queryByText(/two-way/i)).not.toBeInTheDocument();
        expect(within(card).queryByText(/contact sync/i)).not.toBeInTheDocument();
        expect(within(card).queryByText(/email notifications/i)).not.toBeInTheDocument();
      }
    });

    it('shows the department feed URL with a copy button on a connected iCalendar card', async () => {
      mockGetIntegrations.mockResolvedValue([calendarRow('ical', 'iCalendar (ICS)', 'connected')]);

      renderPage();
      const card = await screen.findByTestId('integration-card-ical');
      const input = await within(card).findByLabelText('Department events feed URL');
      expect(input).toHaveValue(`${window.location.origin}${firstPath}`);
      expect(within(card).getByRole('button', { name: 'Copy feed link' })).toBeInTheDocument();
      expect(within(card).getByText('Department events feed')).toBeInTheDocument();
      expect(mockGetIcalFeed).toHaveBeenCalledWith('ical-1');
    });

    it('says the feed link could not be loaded, and asks again, rather than showing no link', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([calendarRow('ical', 'iCalendar (ICS)', 'connected')]);
      mockGetIcalFeed.mockReset();
      mockGetIcalFeed
        .mockRejectedValueOnce(new Error('Server error'))
        .mockResolvedValue({ token: 'first-token', feed_path: firstPath });

      renderPage();
      const card = await screen.findByTestId('integration-card-ical');
      expect(await within(card).findByText('Could not load the calendar feed link')).toBeInTheDocument();

      await user.click(within(card).getByRole('button', { name: 'Try again' }));
      expect(await within(card).findByLabelText('Department events feed URL')).toHaveValue(
        `${window.location.origin}${firstPath}`
      );
      expect(mockGetIcalFeed).toHaveBeenCalledTimes(2);
    });

    it('resets the feed link only after confirmation', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([calendarRow('ical', 'iCalendar (ICS)', 'connected')]);

      renderPage();
      const card = await screen.findByTestId('integration-card-ical');
      await within(card).findByLabelText('Department events feed URL');

      await user.click(within(card).getByRole('button', { name: 'Reset link' }));
      await user.click(await screen.findByRole('button', { name: 'Keep current link' }));
      expect(mockRotateIcalFeed).not.toHaveBeenCalled();

      await user.click(within(card).getByRole('button', { name: 'Reset link' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Reset link' }));

      await waitFor(() => {
        expect(within(card).getByLabelText('Department events feed URL')).toHaveValue(
          `${window.location.origin}${secondPath}`
        );
      });
      expect(mockRotateIcalFeed).toHaveBeenCalledWith('ical-1');
    });

    describe('Disconnecting the iCalendar feed', () => {
      beforeEach(() => {
        mockDisconnectIntegration.mockReset();
        mockDisconnectIntegration.mockResolvedValue(undefined);
      });

      it('warns that subscribers lose the link for good, not that settings are kept', async () => {
        const user = userEvent.setup();
        mockGetIntegrations.mockResolvedValue([calendarRow('ical', 'iCalendar (ICS)', 'connected')]);

        renderPage();
        const card = await screen.findByTestId('integration-card-ical');
        await user.click(within(card).getByRole('button', { name: 'Disconnect iCalendar (ICS)' }));

        const dialog = await screen.findByRole('dialog', { name: 'Disconnect iCalendar (ICS)?' });
        expect(dialog).toHaveTextContent('every calendar subscribed to it stops updating');
        expect(dialog).toHaveTextContent('Reconnecting does not bring the link back: it issues a new one');
        expect(dialog).not.toHaveTextContent('saved settings are kept');

        await user.click(within(dialog).getByRole('button', { name: 'Keep it connected' }));
        expect(mockDisconnectIntegration).not.toHaveBeenCalled();
      });

      it('keeps the generic wording for other integrations', async () => {
        const user = userEvent.setup();
        mockGetIntegrations.mockResolvedValue(mockIntegrations);

        renderPage();
        await screen.findByText('Slack');
        await user.click(screen.getByRole('button', { name: 'Disconnect Generic ePCR Import' }));

        const dialog = await screen.findByRole('dialog', { name: 'Disconnect Generic ePCR Import?' });
        expect(dialog).toHaveTextContent(
          'Generic ePCR Import stops working for the department until it is connected again. Its saved settings are kept.'
        );
        expect(dialog).not.toHaveTextContent('feed link');
      });
    });

    describe('iCalendar feed settings', () => {
      beforeEach(() => {
        mockUpdateIntegration.mockReset();
        mockUpdateIntegration.mockImplementation((id: string, config: Record<string, unknown>) =>
          Promise.resolve({ ...calendarRow('ical', 'iCalendar (ICS)', 'connected'), id, config })
        );
        mockConnectIntegration.mockReset();
        mockConnectIntegration.mockImplementation((id: string, config: Record<string, unknown>) =>
          Promise.resolve({ ...calendarRow('ical', 'iCalendar (ICS)', 'connected'), id, config })
        );
      });

      it('shows the stored filter and saves the event types and shifts chosen', async () => {
        const user = userEvent.setup();
        mockGetIntegrations.mockResolvedValue([
          {
            ...calendarRow('ical', 'iCalendar (ICS)', 'connected'),
            config: { included_event_types: ['training'], include_shifts: false, feed_token_hash: '••••' },
          },
        ]);

        renderPage();
        const card = await screen.findByTestId('integration-card-ical');
        await user.click(within(card).getByRole('button', { name: 'iCalendar (ICS) settings' }));

        const dialog = await screen.findByRole('dialog', { name: 'iCalendar (ICS) settings' });
        expect(within(dialog).getByRole('checkbox', { name: 'Training' })).toBeChecked();
        expect(within(dialog).getByRole('checkbox', { name: 'Fundraiser' })).not.toBeChecked();
        const shifts = within(dialog).getByRole('checkbox', { name: /Include duty shifts/ });
        expect(shifts).not.toBeChecked();
        expect(dialog).toHaveTextContent('The feed link does not change.');

        await user.click(within(dialog).getByRole('checkbox', { name: 'Fundraiser' }));
        await user.click(within(dialog).getByRole('checkbox', { name: 'Training' }));
        await user.click(shifts);
        const outreach = within(dialog).getByRole('checkbox', { name: /Show who asked for an outreach event/ });
        expect(outreach).not.toBeChecked();
        await user.click(outreach);
        await user.click(within(dialog).getByTestId('settings-submit'));

        await waitFor(() => {
          expect(mockUpdateIntegration).toHaveBeenCalledWith('ical-1', {
            included_event_types: ['fundraiser'],
            include_shifts: true,
            include_outreach_details: true,
          });
        });
      });

      it('connects with every event type and no shifts unless chosen', async () => {
        const user = userEvent.setup();
        mockGetIntegrations.mockResolvedValue([calendarRow('ical', 'iCalendar (ICS)', 'available')]);

        renderPage();
        const card = await screen.findByTestId('integration-card-ical');
        await user.click(within(card).getByRole('button', { name: 'Connect iCalendar (ICS)' }));
        const dialog = await screen.findByRole('dialog', { name: 'Connect iCalendar (ICS)' });
        await user.click(within(dialog).getByTestId('connect-submit'));

        await waitFor(() => {
          expect(mockConnectIntegration).toHaveBeenCalledWith('ical-1', {
            included_event_types: [],
            include_shifts: false,
            include_outreach_details: false,
          });
        });
      });
    });

    it('does not fetch the feed link while the iCalendar card is not connected', async () => {
      mockGetIntegrations.mockResolvedValue([calendarRow('ical', 'iCalendar (ICS)', 'available')]);

      renderPage();
      const card = await screen.findByTestId('integration-card-ical');
      expect(within(card).queryByLabelText('Department events feed URL')).not.toBeInTheDocument();
      expect(mockGetIcalFeed).not.toHaveBeenCalled();
    });
  });

  describe('Google Calendar connect', () => {
    const gcal = (overrides: Record<string, unknown> = {}) => ({
      id: 'gcal-1',
      organization_id: 'org-1',
      integration_type: 'google-calendar',
      name: 'Google Calendar',
      description: 'Publish department events one way',
      category: 'Calendar',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      last_sync_at: null,
      last_error: null,
      last_error_at: null,
      consecutive_error_count: 0,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      ...overrides,
    });
    const connected = gcal({
      status: 'connected' as const,
      enabled: true,
      config: {
        account_email: 'calendar@dept.org',
        calendar_name: 'Falls Station Events',
        calendar_id: 'cal-1',
        sync_descriptions: false,
      },
      last_sync_at: '2026-10-15T14:00:00Z',
    });

    beforeEach(() => {
      mockStartGoogleCalendarConnect.mockReset();
      mockStartGoogleCalendarConnect.mockResolvedValue('https://accounts.google.com/o/oauth2/v2/auth?state=s');
      mockUpdateIntegration.mockReset();
      mockDisconnectIntegration.mockReset();
      mockDisconnectIntegration.mockResolvedValue(undefined);
    });

    it('offers Connect with Google instead of the connect form, and hands off to Google', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([gcal()]);
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: { ...originalLocation, href: '' },
      });
      try {
        renderPage();
        const card = await screen.findByTestId('integration-card-google-calendar');
        expect(within(card).queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
        await user.click(within(card).getByRole('button', { name: /Connect with Google/ }));
        await waitFor(() => {
          expect(window.location.href).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=s');
        });
        expect(mockStartGoogleCalendarConnect).toHaveBeenCalled();
        expect(mockConnectIntegration).not.toHaveBeenCalled();
      } finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          writable: true,
          value: originalLocation,
        });
      }
    });

    it('shows the account, the calendar and when events were last published', async () => {
      mockGetIntegrations.mockResolvedValue([connected]);
      renderPage();
      const card = await screen.findByTestId('integration-card-google-calendar');
      expect(within(card).getByText('calendar@dept.org')).toBeInTheDocument();
      expect(within(card).getByText('Falls Station Events')).toBeInTheDocument();
      expect(within(card).getByText(/October 15, 2026/)).toBeInTheDocument();
      expect(within(card).getByRole('switch', { name: 'Sync event descriptions' })).toHaveAttribute(
        'aria-checked',
        'false'
      );
      // One Disconnect, from the panel, not a second generic one.
      expect(within(card).getAllByRole('button', { name: 'Disconnect' })).toHaveLength(1);
    });

    it('shows the last error and how many runs in a row failed', async () => {
      mockGetIntegrations.mockResolvedValue([
        {
          ...connected,
          last_error: 'Google Calendar is rate limiting requests',
          last_error_at: '2026-10-15T15:00:00Z',
          consecutive_error_count: 3,
        },
      ]);
      renderPage();
      const card = await screen.findByTestId('integration-card-google-calendar');
      expect(within(card).getByText(/rate limiting requests/)).toBeInTheDocument();
      expect(within(card).getByText(/3 failed runs in a row/)).toBeInTheDocument();
    });

    it('says Reconnect required when the grant stopped working', async () => {
      mockGetIntegrations.mockResolvedValue([
        gcal({
          status: 'error' as const,
          config: { account_email: 'calendar@dept.org', calendar_name: 'Falls Station Events' },
          last_error: 'Reconnect required: the calendar provider no longer accepts the stored authorization.',
          consecutive_error_count: 1,
        }),
      ]);
      renderPage();
      const card = await screen.findByTestId('integration-card-google-calendar');
      expect(within(card).getByRole('alert')).toHaveTextContent('Reconnect required');
      expect(within(card).getByRole('button', { name: /Reconnect with Google/ })).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    });

    it('turns description publishing on through a settings update', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([connected]);
      mockUpdateIntegration.mockResolvedValue({
        ...connected,
        config: { ...connected.config, sync_descriptions: true },
      });
      renderPage();
      const card = await screen.findByTestId('integration-card-google-calendar');
      await user.click(within(card).getByRole('switch', { name: 'Sync event descriptions' }));
      await waitFor(() => {
        expect(within(card).getByRole('switch', { name: 'Sync event descriptions' })).toHaveAttribute(
          'aria-checked',
          'true'
        );
      });
      expect(mockUpdateIntegration).toHaveBeenCalledWith('gcal-1', { sync_descriptions: true });
    });

    it('disconnects only after confirmation', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([connected]);
      renderPage();
      const card = await screen.findByTestId('integration-card-google-calendar');

      await user.click(within(card).getByRole('button', { name: 'Disconnect' }));
      await user.click(await screen.findByRole('button', { name: 'Stay connected' }));
      expect(mockDisconnectIntegration).not.toHaveBeenCalled();

      mockGetIntegrations.mockResolvedValue([gcal()]);
      await user.click(within(card).getByRole('button', { name: 'Disconnect' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
      expect(mockDisconnectIntegration).toHaveBeenCalledWith('gcal-1');
      expect(await screen.findByRole('button', { name: /Connect with Google/ })).toBeInTheDocument();
    });

    it('reports the outcome of the return from Google', async () => {
      mockGetIntegrations.mockResolvedValue([connected]);
      const { unmount } = render(
        <MemoryRouter initialEntries={['/integrations?google_calendar=connected']}>
          <ConfirmProvider>
            <IntegrationsPage />
          </ConfirmProvider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Google Calendar connected'));
      });
      unmount();

      render(
        <MemoryRouter initialEntries={['/integrations?google_calendar_error=calendar_create_failed']}>
          <ConfirmProvider>
            <IntegrationsPage />
          </ConfirmProvider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('could not be created'));
      });
    });
  });

  describe('Outlook connect', () => {
    const outlook = (overrides: Record<string, unknown> = {}) => ({
      id: 'outlook-1',
      organization_id: 'org-1',
      integration_type: 'outlook',
      name: 'Microsoft Outlook',
      description: 'Publish department events one way',
      category: 'Calendar',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      last_sync_at: null,
      last_error: null,
      last_error_at: null,
      consecutive_error_count: 0,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      ...overrides,
    });
    const connected = outlook({
      status: 'connected' as const,
      enabled: true,
      config: {
        account_email: 'calendar@dept.org',
        calendar_name: 'Falls Station Events',
        calendar_id: 'AAMk=',
        sync_descriptions: false,
      },
      last_sync_at: '2026-10-15T14:00:00Z',
    });

    beforeEach(() => {
      mockStartOutlookCalendarConnect.mockReset();
      mockStartOutlookCalendarConnect.mockResolvedValue(
        'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?state=s'
      );
      mockStartGoogleCalendarConnect.mockReset();
      mockUpdateIntegration.mockReset();
      mockDisconnectIntegration.mockReset();
      mockDisconnectIntegration.mockResolvedValue(undefined);
    });

    it('offers Connect with Microsoft instead of the connect form, and hands off to Microsoft', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([outlook()]);
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        writable: true,
        value: { ...originalLocation, href: '' },
      });
      try {
        renderPage();
        const card = await screen.findByTestId('integration-card-outlook');
        expect(within(card).queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
        await user.click(within(card).getByRole('button', { name: /Connect with Microsoft/ }));
        await waitFor(() => {
          expect(window.location.href).toBe(
            'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?state=s'
          );
        });
        expect(mockStartOutlookCalendarConnect).toHaveBeenCalled();
        expect(mockStartGoogleCalendarConnect).not.toHaveBeenCalled();
        expect(mockConnectIntegration).not.toHaveBeenCalled();
      } finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          writable: true,
          value: originalLocation,
        });
      }
    });

    it('shows the account, the calendar, the description switch and one Disconnect', async () => {
      mockGetIntegrations.mockResolvedValue([connected]);
      renderPage();
      const card = await screen.findByTestId('integration-card-outlook');
      expect(within(card).getByText('calendar@dept.org')).toBeInTheDocument();
      expect(within(card).getByText('Falls Station Events')).toBeInTheDocument();
      expect(within(card).getByText(/October 15, 2026/)).toBeInTheDocument();
      expect(within(card).getByRole('switch', { name: 'Sync event descriptions' })).toHaveAttribute(
        'aria-checked',
        'false'
      );
      expect(within(card).getAllByRole('button', { name: 'Disconnect' })).toHaveLength(1);
    });

    it('says Reconnect required and offers Reconnect with Microsoft', async () => {
      mockGetIntegrations.mockResolvedValue([
        outlook({
          status: 'error' as const,
          config: { account_email: 'calendar@dept.org', calendar_name: 'Falls Station Events' },
          last_error: 'Reconnect required: the calendar provider no longer accepts the stored authorization.',
          consecutive_error_count: 1,
        }),
      ]);
      renderPage();
      const card = await screen.findByTestId('integration-card-outlook');
      expect(within(card).getByRole('alert')).toHaveTextContent('Reconnect required');
      expect(within(card).getByRole('button', { name: /Reconnect with Microsoft/ })).toBeInTheDocument();
    });

    it('turns description publishing on through a settings update', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([connected]);
      mockUpdateIntegration.mockResolvedValue({
        ...connected,
        config: { ...connected.config, sync_descriptions: true },
      });
      renderPage();
      const card = await screen.findByTestId('integration-card-outlook');
      await user.click(within(card).getByRole('switch', { name: 'Sync event descriptions' }));
      await waitFor(() => {
        expect(within(card).getByRole('switch', { name: 'Sync event descriptions' })).toHaveAttribute(
          'aria-checked',
          'true'
        );
      });
      expect(mockUpdateIntegration).toHaveBeenCalledWith('outlook-1', { sync_descriptions: true });
    });

    it('disconnects only after a confirmation that says the access is not handed back', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([connected]);
      renderPage();
      const card = await screen.findByTestId('integration-card-outlook');

      await user.click(within(card).getByRole('button', { name: 'Disconnect' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Disconnect Microsoft Outlook?');
      expect(dialog).toHaveTextContent('My Apps');
      await user.click(within(dialog).getByRole('button', { name: 'Stay connected' }));
      expect(mockDisconnectIntegration).not.toHaveBeenCalled();

      mockGetIntegrations.mockResolvedValue([outlook()]);
      await user.click(within(card).getByRole('button', { name: 'Disconnect' }));
      const again = await screen.findByRole('dialog');
      await user.click(within(again).getByRole('button', { name: 'Disconnect' }));
      expect(mockDisconnectIntegration).toHaveBeenCalledWith('outlook-1');
      expect(await screen.findByRole('button', { name: /Connect with Microsoft/ })).toBeInTheDocument();
    });

    it('reports the outcome of the return from Microsoft', async () => {
      mockGetIntegrations.mockResolvedValue([connected]);
      const { unmount } = render(
        <MemoryRouter initialEntries={['/integrations?outlook_calendar=connected']}>
          <ConfirmProvider>
            <IntegrationsPage />
          </ConfirmProvider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Microsoft Outlook connected'));
      });
      unmount();

      render(
        <MemoryRouter initialEntries={['/integrations?outlook_calendar_error=access_denied']}>
          <ConfirmProvider>
            <IntegrationsPage />
          </ConfirmProvider>
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          'Microsoft Outlook was not connected. Microsoft sign-in was cancelled.'
        );
      });
    });
  });

  describe('Claude (MCP)', () => {
    const mcpAvailable = {
      id: 'mcp-1',
      organization_id: 'org-1',
      integration_type: 'claude-mcp',
      name: 'Claude (MCP)',
      description: 'Let Claude answer questions about the department',
      category: 'AI Assistants',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const mcpConnected = {
      ...mcpAvailable,
      status: 'connected' as const,
      enabled: true,
      config: {
        access_mode: 'read_write',
        expose_finance: true,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
      },
    };

    beforeEach(() => {
      mockGetMcpStatus.mockReset();
      mockGetMcpStatus.mockResolvedValue({
        enabled: true,
        endpoint_path: '/api/mcp',
        access_mode: 'read_write',
        expose_finance: true,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        active_key: null,
      });
    });

    it('connects with the defaults: read-only and nothing extra shared', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpAvailable]);
      mockConnectIntegration.mockResolvedValue(mcpConnected);

      renderPage();
      await screen.findByText('Claude (MCP)');
      const card = screen.getByTestId('integration-card-claude-mcp');
      await user.click(within(card).getByText('Connect'));
      expect(screen.getByLabelText('Access')).toHaveValue('read_only');
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('mcp-1', {
        access_mode: 'read_only',
        expose_finance: false,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        oauth_enabled: false,
      });
    });

    it('sends the chosen access mode and switches', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpAvailable]);
      mockConnectIntegration.mockResolvedValue(mcpConnected);

      renderPage();
      await screen.findByText('Claude (MCP)');
      await user.click(within(screen.getByTestId('integration-card-claude-mcp')).getByText('Connect'));
      await user.selectOptions(screen.getByLabelText('Access'), 'read_write');
      await user.click(screen.getByLabelText(/Share finance totals/));
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('mcp-1', {
        access_mode: 'read_write',
        expose_finance: true,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        oauth_enabled: false,
      });
    });

    it('sends the member sign-in switch when it is turned on', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpAvailable]);
      mockConnectIntegration.mockResolvedValue(mcpConnected);

      renderPage();
      await screen.findByText('Claude (MCP)');
      await user.click(within(screen.getByTestId('integration-card-claude-mcp')).getByText('Connect'));
      await user.click(screen.getByLabelText(/Let members connect with their own account/));
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('mcp-1', {
        access_mode: 'read_only',
        expose_finance: false,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        oauth_enabled: true,
      });
    });

    it('sends the medical supply switch when it is turned on', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpAvailable]);
      mockConnectIntegration.mockResolvedValue(mcpConnected);

      renderPage();
      await screen.findByText('Claude (MCP)');
      await user.click(within(screen.getByTestId('integration-card-claude-mcp')).getByText('Connect'));
      expect(screen.getByLabelText(/Share medical supply inventory/)).not.toBeChecked();
      await user.click(screen.getByLabelText(/Share medical supply inventory/));
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('mcp-1', {
        access_mode: 'read_only',
        expose_finance: false,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: true,
        oauth_enabled: false,
      });
    });

    it('shows the stored medical supply switch in the settings form', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([
        { ...mcpConnected, config: { ...mcpConnected.config, expose_medical_supplies: true } },
      ]);

      renderPage();
      await screen.findByText('Claude (MCP)');
      await user.click(screen.getByRole('button', { name: 'Claude (MCP) settings' }));
      expect(screen.getByLabelText(/Share medical supply inventory/)).toBeChecked();
    });

    it('shows the service key button to a delegated key manager without integrations.manage', async () => {
      mockCheckPermission.mockImplementation((perm: string) => perm === 'integrations.mcp_keys');

      renderPage();
      const card = await screen.findByTestId('integration-card-claude-mcp-delegated');
      expect(mockGetIntegrations).not.toHaveBeenCalled();
      expect(within(card).getByText('Service key')).toBeInTheDocument();
      expect(within(card).queryByText('Disconnect')).not.toBeInTheDocument();
    });

    it('reaches the service key panel when the integrations list is forbidden', async () => {
      const user = userEvent.setup();
      mockCheckPermission.mockImplementation((perm: string) => perm === 'integrations.mcp_keys');
      mockGetIntegrations.mockRejectedValue(new Error('403'));

      renderPage();
      const card = await screen.findByTestId('integration-card-claude-mcp-delegated');
      expect(mockGetIntegrations).not.toHaveBeenCalled();
      expect(screen.queryByText('No integrations match your search')).not.toBeInTheDocument();
      await user.click(within(card).getByText('Service key'));
      expect(await screen.findByTestId('mcp-key-panel')).toBeInTheDocument();
    });

    it('offers a retry when the delegated status request fails', async () => {
      const user = userEvent.setup();
      mockCheckPermission.mockImplementation((perm: string) => perm === 'integrations.mcp_keys');
      mockGetMcpStatus.mockRejectedValueOnce(new Error('offline'));

      renderPage();
      const alert = await screen.findByTestId('mcp-delegated-error');
      expect(mockGetIntegrations).not.toHaveBeenCalled();
      expect(screen.queryByText('No integrations match your search')).not.toBeInTheDocument();
      expect(screen.queryByTestId('integration-card-claude-mcp-delegated')).not.toBeInTheDocument();

      await user.click(within(alert).getByText('Try again'));
      expect(await screen.findByTestId('integration-card-claude-mcp-delegated')).toBeInTheDocument();
      expect(screen.queryByTestId('mcp-delegated-error')).not.toBeInTheDocument();
      expect(mockGetMcpStatus).toHaveBeenCalledTimes(2);
    });

    it('shows no delegated card when the integration is not connected', async () => {
      mockCheckPermission.mockImplementation((perm: string) => perm === 'integrations.mcp_keys');
      mockGetIntegrations.mockRejectedValue(new Error('403'));
      mockGetMcpStatus.mockResolvedValue({
        enabled: false,
        endpoint_path: '/api/mcp',
        access_mode: 'read_only',
        expose_finance: false,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        active_key: null,
      });

      renderPage();
      await screen.findByText('No integrations match your search');
      expect(screen.queryByTestId('integration-card-claude-mcp-delegated')).not.toBeInTheDocument();
    });

    it('holds the Service key toggle while the panel is issuing a key', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpConnected]);
      let finish: (value: unknown) => void = () => undefined;
      mockCreateMcpKey.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        })
      );

      renderPage();
      await screen.findByText('Claude (MCP)');
      const card = screen.getByTestId('integration-card-claude-mcp');
      const toggle = within(card).getByRole('button', { name: /Service key/ });
      await user.click(toggle);
      await screen.findByTestId('mcp-issue-key');
      await user.click(screen.getByTestId('mcp-issue-key'));

      // Closing the panel now would unmount the only place the one-time
      // plaintext can be rendered; so would disconnecting the integration.
      expect(toggle).toBeDisabled();
      await user.click(toggle);
      expect(screen.getByTestId('mcp-key-panel')).toBeInTheDocument();
      const disconnect = within(card).getByRole('button', { name: /Disconnect/ });
      expect(disconnect).toBeDisabled();
      await user.click(disconnect);
      expect(mockDisconnectIntegration).not.toHaveBeenCalled();

      finish({
        key: {
          id: 'key-1',
          name: 'Claude',
          key_prefix: 'logbook_mcp_abcdefgh',
          expires_at: null,
          last_used_at: null,
          revoked_at: null,
          created_at: '2026-09-03T10:00:00Z',
          created_by: 'admin-1',
          is_active: true,
        },
        plaintext: 'logbook_mcp_abcdefgh_secret',
        revoked: [],
        endpoint_path: '/api/mcp',
      });
      await screen.findByTestId('mcp-issued-key');
      // The panel reloads its status after issuing; the hold lifts when that
      // request settles, not when the plaintext appears.
      await waitFor(() => expect(toggle).toBeEnabled());
      expect(within(card).getByRole('button', { name: /Disconnect/ })).toBeEnabled();
    });

    it('edits a connected integration in place, without reconnecting', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpConnected]);
      mockUpdateIntegration.mockResolvedValue({
        ...mcpConnected,
        config: { ...mcpConnected.config, oauth_enabled: true },
      });

      renderPage();
      await screen.findByText('Claude (MCP)');
      const card = screen.getByTestId('integration-card-claude-mcp');
      await user.click(within(card).getByRole('button', { name: 'Claude (MCP) settings' }));

      // Seeded from what is stored, not the connect defaults.
      expect(screen.getByRole('heading', { name: 'Claude (MCP) settings' })).toBeInTheDocument();
      expect(screen.getByLabelText('Access')).toHaveValue('read_write');
      expect(screen.getByLabelText(/Share finance totals/)).toBeChecked();
      expect(screen.getByLabelText(/Let members connect with their own account/)).not.toBeChecked();

      await user.click(screen.getByLabelText(/Let members connect with their own account/));
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('mcp-1', {
        access_mode: 'read_write',
        expose_finance: true,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        oauth_enabled: true,
      });
      expect(mockConnectIntegration).not.toHaveBeenCalled();
      expect(mockDisconnectIntegration).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.queryByRole('heading', { name: 'Claude (MCP) settings' })).not.toBeInTheDocument()
      );
    });

    it('keeps the form open when saving the settings fails', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpConnected]);
      mockUpdateIntegration.mockRejectedValue(new Error('audit unavailable'));

      renderPage();
      await screen.findByText('Claude (MCP)');
      await user.click(
        within(screen.getByTestId('integration-card-claude-mcp')).getByRole('button', {
          name: 'Claude (MCP) settings',
        })
      );
      await user.click(screen.getByTestId('settings-submit'));

      await waitFor(() => expect(mockUpdateIntegration).toHaveBeenCalled());
      expect(screen.getByRole('heading', { name: 'Claude (MCP) settings' })).toBeInTheDocument();
      expect(screen.getByTestId('settings-submit')).toBeEnabled();
    });

    it('offers no settings button on an integration that is not connected', async () => {
      mockGetIntegrations.mockResolvedValue([mcpAvailable]);

      renderPage();
      await screen.findByText('Claude (MCP)');
      const card = screen.getByTestId('integration-card-claude-mcp');
      expect(within(card).queryByRole('button', { name: 'Claude (MCP) settings' })).not.toBeInTheDocument();
    });

    it('returns to the connect form after the settings form is closed', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpConnected, { ...mcpAvailable, id: 'mcp-2', name: 'Claude (MCP) 2' }]);

      renderPage();
      await screen.findByText('Claude (MCP)');
      await user.click(screen.getByRole('button', { name: 'Claude (MCP) settings' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      // Named after its integration since W73.
      await user.click(screen.getByRole('button', { name: 'Connect Claude (MCP) 2' }));

      expect(screen.getByRole('heading', { name: 'Connect Claude (MCP) 2' })).toBeInTheDocument();
      expect(screen.getByTestId('connect-submit')).toBeInTheDocument();
    });

    it('opens the service key panel from a connected card', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([mcpConnected]);

      renderPage();
      await screen.findByText('Claude (MCP)');
      const card = screen.getByTestId('integration-card-claude-mcp');
      await user.click(within(card).getByText('Service key'));
      expect(await screen.findByTestId('mcp-key-panel')).toBeInTheDocument();
      expect(mockGetMcpStatus).toHaveBeenCalled();
      const filters = screen.getByRole('group', { name: 'Filter by category' });
      expect(within(filters).getByText('AI Assistants')).toBeInTheDocument();
    });
  });

  describe('Microsoft 365', () => {
    const tenant = '11111111-2222-3333-4444-555555555555';
    const client = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const microsoftAvailable = {
      id: 'ms-1',
      organization_id: 'org-1',
      integration_type: 'microsoft-365',
      name: 'Microsoft 365',
      description: 'Create a Microsoft 365 account for each new member',
      category: 'Access Control',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const microsoftConnected = {
      ...microsoftAvailable,
      status: 'connected' as const,
      enabled: true,
      config: {
        tenant_id: tenant,
        client_id: client,
        domain: 'firedept.org',
        usage_location: 'CA',
        license_sku_id: '',
        groups: ['members@firedept.org'],
      },
    };

    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
      mockGetIntegrations.mockReset();
      mockGetIntegrations.mockResolvedValue([microsoftAvailable]);
      mockConnectIntegration.mockReset();
      mockConnectIntegration.mockResolvedValue(microsoftConnected);
      mockUpdateIntegration.mockReset();
      mockUpdateIntegration.mockResolvedValue(microsoftConnected);
    });

    it('connects with the app registration, usage location, license and groups', async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByText('Microsoft 365');
      const card = screen.getByTestId('integration-card-microsoft-365');
      await user.click(within(card).getByText('Connect'));

      expect(screen.getByLabelText('Usage location')).toHaveValue('US');
      // Pasted rather than typed: key-by-key entry of these ids ran the test
      // to 3.3s of its 5s budget alone and past it on a loaded runner, and the
      // keystrokes still queued then landed in the next test's form.
      const paste = async (label: string, value: string) => {
        await user.click(screen.getByLabelText(label));
        await user.paste(value);
      };
      await paste('Directory (tenant) ID', tenant);
      await paste('Application (client) ID', client);
      await paste('Client secret value', ' s3cret ');
      await paste('Domain', 'firedept.org');
      await paste('License SKU ID (optional)', 'c42b9cae-ea4f-4ab7-9717-81576235ccac');
      await user.type(
        screen.getByLabelText('Add new members to these groups (optional)'),
        'members@firedept.org{enter}99999999-8888-7777-6666-555555555555'
      );
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('ms-1', {
        tenant_id: tenant,
        client_id: client,
        client_secret: 's3cret',
        domain: 'firedept.org',
        usage_location: 'US',
        license_sku_id: 'c42b9cae-ea4f-4ab7-9717-81576235ccac',
        client_secret_expires_on: '',
        groups: ['members@firedept.org', '99999999-8888-7777-6666-555555555555'],
        suspend_on_retirement: false,
      });
    });

    it('keeps the stored secret when settings are saved without a new one', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([microsoftConnected]);
      renderPage();
      await screen.findByText('Microsoft 365');
      await user.click(screen.getByRole('button', { name: 'Microsoft 365 settings' }));

      expect(screen.getByLabelText('Usage location')).toHaveValue('CA');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('ms-1', {
        tenant_id: tenant,
        client_id: client,
        client_secret: undefined,
        domain: 'firedept.org',
        usage_location: 'CA',
        license_sku_id: '',
        client_secret_expires_on: '',
        groups: ['members@firedept.org'],
        suspend_on_retirement: false,
      });
    });

    it('saves settings without the client ID it is never shown', async () => {
      // A directory connected through this screen stores the client ID
      // encrypted, so the list never carries it. Sending it blank was refused
      // with 422; leaving it out keeps the stored one.
      const user = userEvent.setup();
      const { client_id: _omitted, ...withoutClient } = microsoftConnected.config;
      mockGetIntegrations.mockResolvedValue([{ ...microsoftConnected, config: withoutClient }]);
      renderPage();
      await screen.findByText('Microsoft 365');
      await user.click(screen.getByRole('button', { name: 'Microsoft 365 settings' }));

      expect(screen.getByLabelText('Application (client) ID')).toHaveAttribute(
        'placeholder',
        'Leave blank to keep the saved ID'
      );
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('ms-1', expect.objectContaining({ client_id: undefined }));
    });

    it('records the client secret expiry date and sends a cleared one as blank', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([
        { ...microsoftConnected, config: { ...microsoftConnected.config, client_secret_expires_on: '2027-06-30' } },
      ]);
      renderPage();
      await screen.findByText('Microsoft 365');
      await user.click(screen.getByRole('button', { name: 'Microsoft 365 settings' }));

      const field = screen.getByLabelText('Client secret expires on (optional)');
      expect(field).toHaveValue('2027-06-30');
      await user.clear(field);
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith(
        'ms-1',
        expect.objectContaining({ client_secret_expires_on: '' })
      );
    });

    it('shows a stored retirement choice as ticked', async () => {
      mockGetIntegrations.mockResolvedValue([
        { ...microsoftConnected, config: { ...microsoftConnected.config, suspend_on_retirement: true } },
      ]);
      const user = userEvent.setup();
      renderPage();
      await screen.findByText('Microsoft 365');
      await user.click(screen.getByRole('button', { name: 'Microsoft 365 settings' }));

      expect(screen.getByRole('checkbox', { name: /Block sign-in when a member retires/ })).toBeChecked();
    });

    it('warns on the card when the client secret is about to expire', async () => {
      mockGetIntegrations.mockResolvedValue([
        { ...microsoftConnected, credential_days_left: 5, credential_expiring: true },
      ]);
      renderPage();
      await screen.findByText('Microsoft 365');
      const card = screen.getByTestId('integration-card-microsoft-365');

      expect(within(card).getByText('Client secret expires in 5 days')).toBeInTheDocument();
    });

    it('says so on the card once the client secret has expired', async () => {
      mockGetIntegrations.mockResolvedValue([
        { ...microsoftConnected, credential_days_left: -2, credential_expiring: true },
      ]);
      renderPage();
      await screen.findByText('Microsoft 365');
      const card = screen.getByTestId('integration-card-microsoft-365');

      expect(within(card).getByText('Client secret expired')).toBeInTheDocument();
    });

    it('says nothing about the secret while it is not close to expiring', async () => {
      mockGetIntegrations.mockResolvedValue([
        { ...microsoftConnected, credential_days_left: 90, credential_expiring: false },
      ]);
      renderPage();
      await screen.findByText('Microsoft 365');
      const card = screen.getByTestId('integration-card-microsoft-365');

      expect(within(card).queryByText(/Client secret expire/)).not.toBeInTheDocument();
    });

    it('leaves connecting to an organization administrator', async () => {
      mockCheckPermission.mockImplementation((permission: string) => permission !== 'admin.access');
      renderPage();
      await screen.findByText('Microsoft 365');
      const card = screen.getByTestId('integration-card-microsoft-365');

      expect(within(card).queryByText('Connect')).not.toBeInTheDocument();
      expect(within(card).getByText('An organization administrator connects this')).toBeInTheDocument();
    });

    it('offers linking existing members once connected', async () => {
      mockGetIntegrations.mockResolvedValue([microsoftConnected]);
      renderPage();
      await screen.findByText('Microsoft 365');
      const card = screen.getByTestId('integration-card-microsoft-365');

      expect(within(card).getByText('Link existing members')).toBeInTheDocument();
    });
  });

  describe('Google Workspace', () => {
    const workspaceAvailable = {
      id: 'gws-1',
      organization_id: 'org-1',
      integration_type: 'google-workspace',
      name: 'Google Workspace',
      description: 'Create a Google Workspace account for each new member',
      category: 'Access Control',
      status: 'available' as const,
      config: {},
      enabled: false,
      contains_phi: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const workspaceConnected = {
      ...workspaceAvailable,
      status: 'connected' as const,
      enabled: true,
      config: {
        admin_email: 'admin@firedept.org',
        domain: 'firedept.org',
        org_unit_path: '/Members',
        group_emails: ['members@firedept.org'],
      },
    };

    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
      mockGetIntegrations.mockReset();
      mockGetIntegrations.mockResolvedValue([workspaceAvailable]);
      mockConnectIntegration.mockReset();
      mockConnectIntegration.mockResolvedValue(workspaceConnected);
      mockUpdateIntegration.mockReset();
      mockUpdateIntegration.mockResolvedValue(workspaceConnected);
    });

    it('connects with the uploaded key, domain, org unit and groups', async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByText('Google Workspace');
      const card = screen.getByTestId('integration-card-google-workspace');
      await user.click(within(card).getByText('Connect'));

      const key = new File(['{"type":"service_account"}'], 'key.json', { type: 'application/json' });
      await user.upload(screen.getByLabelText('Service account key (JSON)'), key);
      await screen.findByText(/Loaded key\.json/);
      await user.type(screen.getByLabelText('Admin to act as'), 'admin@firedept.org');
      await user.type(screen.getByLabelText('Domain'), 'firedept.org');
      await user.clear(screen.getByLabelText('Organizational unit'));
      await user.type(screen.getByLabelText('Organizational unit'), '/Members');
      await user.type(
        screen.getByLabelText('Add new members to these groups (optional)'),
        'members@firedept.org{enter}all@firedept.org'
      );
      await user.click(screen.getByTestId('connect-submit'));

      expect(mockConnectIntegration).toHaveBeenCalledWith('gws-1', {
        service_account_key: '{"type":"service_account"}',
        admin_email: 'admin@firedept.org',
        domain: 'firedept.org',
        org_unit_path: '/Members',
        group_emails: ['members@firedept.org', 'all@firedept.org'],
        suspend_on_retirement: false,
        sheets_folder_id: null,
      });
    });

    it('keeps the stored key when settings are saved without a new file', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([workspaceConnected]);
      renderPage();
      await screen.findByText('Google Workspace');
      await user.click(screen.getByRole('button', { name: 'Google Workspace settings' }));

      expect(screen.getByLabelText('Domain')).toHaveValue('firedept.org');
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith('gws-1', {
        service_account_key: undefined,
        admin_email: 'admin@firedept.org',
        domain: 'firedept.org',
        org_unit_path: '/Members',
        group_emails: ['members@firedept.org'],
        suspend_on_retirement: false,
        sheets_folder_id: null,
      });
    });

    it('sets the reports folder from its address, and clears it when emptied', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([
        { ...workspaceConnected, config: { ...workspaceConnected.config, sheets_folder_id: '0OldFolderId1' } },
      ]);
      renderPage();
      await screen.findByText('Google Workspace');
      await user.click(screen.getByRole('button', { name: 'Google Workspace settings' }));

      const folder = screen.getByLabelText('Reports folder for Google Sheets (optional)');
      expect(folder).toHaveValue('0OldFolderId1');
      await user.clear(folder);
      await user.type(folder, 'https://drive.google.com/drive/folders/1NewFolder_Id?usp=sharing');
      await user.click(screen.getByTestId('settings-submit'));
      expect(mockUpdateIntegration).toHaveBeenLastCalledWith(
        'gws-1',
        expect.objectContaining({ sheets_folder_id: '1NewFolder_Id' })
      );

      await user.click(screen.getByRole('button', { name: 'Google Workspace settings' }));
      await user.clear(screen.getByLabelText('Reports folder for Google Sheets (optional)'));
      await user.click(screen.getByTestId('settings-submit'));
      expect(mockUpdateIntegration).toHaveBeenLastCalledWith(
        'gws-1',
        expect.objectContaining({ sheets_folder_id: null })
      );
    });

    it('saves the other settings and keeps the stored folder when the folder is not an id', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([
        { ...workspaceConnected, config: { ...workspaceConnected.config, sheets_folder_id: '0OldFolderId1' } },
      ]);
      renderPage();
      await screen.findByText('Google Workspace');
      await user.click(screen.getByRole('button', { name: 'Google Workspace settings' }));

      await user.click(screen.getByRole('checkbox', { name: /Suspend the account when a member retires/ }));
      const folder = screen.getByLabelText('Reports folder for Google Sheets (optional)');
      await user.clear(folder);
      await user.type(folder, 'https://drive.google.com/file/d/abc/view');
      expect(folder).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(/Not a Drive folder ID/)).toBeInTheDocument();
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledTimes(1);
      const sent = mockUpdateIntegration.mock.calls[0]?.[1] as Record<string, unknown> | undefined;
      expect(sent?.['suspend_on_retirement']).toBe(true);
      expect(sent).not.toHaveProperty('sheets_folder_id');

      // The dialog stays open with the refused entry and its reason, rather
      // than closing on the save and losing both.
      await waitFor(() => expect(screen.getByTestId('settings-submit')).toBeEnabled());
      expect(screen.getByLabelText('Reports folder for Google Sheets (optional)')).toHaveValue(
        'https://drive.google.com/file/d/abc/view'
      );
      expect(screen.getByText(/Not a Drive folder ID/)).toBeInTheDocument();
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(expect.stringContaining('but not the reports folder'));
      expect(vi.mocked(toast.success)).not.toHaveBeenCalledWith('Google Workspace settings saved');
    });

    it('turns on suspending the account when a member retires', async () => {
      const user = userEvent.setup();
      mockGetIntegrations.mockResolvedValue([workspaceConnected]);
      renderPage();
      await screen.findByText('Google Workspace');
      await user.click(screen.getByRole('button', { name: 'Google Workspace settings' }));

      const box = screen.getByRole('checkbox', { name: /Suspend the account when a member retires/ });
      expect(box).not.toBeChecked();
      await user.click(box);
      await user.click(screen.getByTestId('settings-submit'));

      expect(mockUpdateIntegration).toHaveBeenCalledWith(
        'gws-1',
        expect.objectContaining({ suspend_on_retirement: true })
      );
    });

    it('leaves connecting to an organization administrator', async () => {
      mockCheckPermission.mockImplementation((permission: string) => permission !== 'admin.access');
      renderPage();
      await screen.findByText('Google Workspace');
      const card = screen.getByTestId('integration-card-google-workspace');

      expect(within(card).queryByText('Connect')).not.toBeInTheDocument();
      expect(within(card).getByText('An organization administrator connects this')).toBeInTheDocument();
    });

    it('offers a non-administrator no way to change or disconnect it', async () => {
      mockCheckPermission.mockImplementation((permission: string) => permission !== 'admin.access');
      mockGetIntegrations.mockResolvedValue([workspaceConnected]);
      renderPage();
      await screen.findByText('Google Workspace');
      const card = screen.getByTestId('integration-card-google-workspace');

      expect(within(card).queryByText('Disconnect')).not.toBeInTheDocument();
      expect(within(card).queryByRole('button', { name: 'Google Workspace settings' })).not.toBeInTheDocument();
      expect(within(card).getByText('Test')).toBeInTheDocument();
      expect(within(card).queryByText('Link existing members')).not.toBeInTheDocument();
    });

    describe('Accounts needing attention', () => {
      const items = [
        {
          user_id: 'u-gone',
          member_name: 'Gone Member',
          primary_email: 'gone@firedept.org',
          issue: 'not_suspended',
          label: 'Left, but the account is not suspended',
          detail: 'Google Workspace is busy or unavailable.',
          since: '2026-10-14T08:00:00Z',
          overdue: true,
        },
        {
          user_id: 'u-new',
          member_name: 'New Member',
          primary_email: 'new@firedept.org',
          issue: 'setup_unfinished',
          label: 'Account setup unfinished',
          detail: null,
          since: null,
          overdue: false,
        },
      ];

      beforeEach(() => {
        vi.mocked(toast.error).mockClear();
        mockGetGoogleWorkspaceAttention.mockReset();
        mockGetGoogleWorkspaceAttention.mockResolvedValue(items);
      });

      it('lists each account with its reason and a link to the member', async () => {
        const user = userEvent.setup();
        mockGetIntegrations.mockResolvedValue([workspaceConnected]);
        renderPage();
        const card = await screen.findByTestId('integration-card-google-workspace');
        await user.click(await within(card).findByRole('button', { name: '2 need attention' }));

        const list = screen.getByRole('list', { name: 'Google Workspace accounts needing attention' });
        const [gone, fresh] = within(list).getAllByRole('listitem');
        expect(within(list).getByRole('link', { name: 'Gone Member' })).toHaveAttribute('href', '/members/u-gone');
        expect(gone).toHaveTextContent('Left, but the account is not suspended');
        expect(gone).toHaveTextContent('Google Workspace is busy or unavailable.');
        expect(gone).toHaveTextContent('Over a day');
        expect(fresh).toHaveTextContent('Account setup unfinished');
        expect(fresh).not.toHaveTextContent('Over a day');
      });

      it('shows nothing when every account is in order', async () => {
        mockGetGoogleWorkspaceAttention.mockResolvedValue([]);
        mockGetIntegrations.mockResolvedValue([workspaceConnected]);
        renderPage();
        await screen.findByText('Google Workspace');
        await waitFor(() => expect(mockGetGoogleWorkspaceAttention).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('button', { name: /need attention/ })).not.toBeInTheDocument();
      });

      it('does not ask before the integration is connected', async () => {
        renderPage();
        await screen.findByText('Google Workspace');
        expect(mockGetGoogleWorkspaceAttention).not.toHaveBeenCalled();
      });

      it('reports a list that could not be loaded', async () => {
        mockGetGoogleWorkspaceAttention.mockRejectedValue(new Error('boom'));
        mockGetIntegrations.mockResolvedValue([workspaceConnected]);
        renderPage();
        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith('Could not load Google Workspace accounts needing attention')
        );
      });
    });

    describe('Link existing members', () => {
      const counts = {
        already_linked: 2,
        unfinished: 1,
        departed: 1,
        not_in_google: 3,
        off_domain: 0,
        account_in_use: 1,
      };

      beforeEach(() => {
        mockGetIntegrations.mockResolvedValue([workspaceConnected]);
        vi.mocked(toast.success).mockClear();
        vi.mocked(toast.error).mockClear();
        mockLinkExistingGoogleMembers.mockReset();
        mockLinkExistingGoogleMembers.mockImplementation((expected?: number) =>
          Promise.resolve({ applied: expected !== undefined, linked: 4, ...counts })
        );
      });

      it('previews, confirms, then links', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText('Google Workspace');
        const card = screen.getByTestId('integration-card-google-workspace');
        await user.click(within(card).getByText('Link existing members'));

        expect(await screen.findByText('Link 4 existing members to Google?')).toBeInTheDocument();
        expect(
          screen.getByText(
            /Skipped: 2 already linked, 1 whose account setup is unfinished \(retry from their profile\), 3 with no account at their address, 1 who have already left, 1 whose account is still recorded for another member\./
          )
        ).toBeInTheDocument();
        expect(mockLinkExistingGoogleMembers).toHaveBeenCalledTimes(1);
        expect(mockLinkExistingGoogleMembers).toHaveBeenCalledWith();

        await user.click(screen.getByRole('button', { name: 'Link accounts' }));

        await waitFor(() => expect(mockLinkExistingGoogleMembers).toHaveBeenCalledWith(4));
        expect(toast.success).toHaveBeenCalledWith('Linked 4 members to Google Workspace');
      });

      it('links nothing when the officer declines', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText('Google Workspace');
        await user.click(screen.getByText('Link existing members'));
        await user.click(await screen.findByRole('button', { name: 'Not now' }));

        expect(mockLinkExistingGoogleMembers).toHaveBeenCalledTimes(1);
        expect(mockLinkExistingGoogleMembers).toHaveBeenCalledWith();
      });

      it('asks nothing when there is no one to link', async () => {
        const user = userEvent.setup();
        mockLinkExistingGoogleMembers.mockResolvedValue({ applied: false, linked: 0, ...counts });
        renderPage();
        await screen.findByText('Google Workspace');
        await user.click(screen.getByText('Link existing members'));

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith(
            'No members to link. Skipped: 2 already linked, 1 whose account setup is unfinished (retry from their profile), 3 with no account at their address, 1 who have already left, 1 whose account is still recorded for another member.'
          )
        );
        expect(screen.queryByRole('button', { name: 'Link accounts' })).not.toBeInTheDocument();
        expect(mockLinkExistingGoogleMembers).toHaveBeenCalledTimes(1);
      });

      it('reports a failure', async () => {
        const user = userEvent.setup();
        mockLinkExistingGoogleMembers.mockRejectedValue(new Error('boom'));
        renderPage();
        await screen.findByText('Google Workspace');
        await user.click(screen.getByText('Link existing members'));

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith('Could not link existing members to Google Workspace')
        );
      });
    });
  });
});

describe('IntegrationsPage — app review pass 8', () => {
  beforeEach(() => {
    mockGetIntegrations.mockReset();
    mockConnectIntegration.mockReset();
    mockTestConnection.mockReset();
    mockCheckPermission.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    mockGetIntegrations.mockResolvedValue(mockIntegrations);
    mockCheckPermission.mockReturnValue(true);
  });

  const renderAt = (entry: string) =>
    render(
      <MemoryRouter initialEntries={[entry]}>
        <ConfirmProvider>
          <IntegrationsPage />
        </ConfirmProvider>
      </MemoryRouter>
    );

  it('does not print the text a Salesforce error link carries', async () => {
    renderAt('/integrations?salesforce_error=Call%20555-0100%20to%20restore%20access');

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith(
      "Salesforce did not complete the connection. Connect again, and check the Connected App's settings if it fails again."
    );
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringMatching(/555-0100|restore access/));
  });

  it('explains a refused Salesforce sign-in in words', async () => {
    renderAt('/integrations?salesforce_error=access_denied');

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Salesforce sign-in was cancelled or refused. Connect again to retry.')
    );
  });

  it('keeps the other Test buttons usable while one integration is tested, and refreshes the card after', async () => {
    const user = userEvent.setup();
    const epcr = { ...(mockIntegrations[2] ?? {}), id: 'int-3' };
    const slack = { ...(mockIntegrations[0] ?? {}), status: 'connected' as const, enabled: true };
    mockGetIntegrations.mockResolvedValueOnce([slack, epcr]).mockResolvedValue([slack, { ...epcr, health: 'failing' }]);
    let finishTest: (value: { success: boolean; message: string }) => void = () => undefined;
    mockTestConnection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishTest = resolve;
        })
    );
    renderPage();
    await screen.findByText('Generic ePCR Import');

    await user.click(screen.getByRole('button', { name: 'Test Generic ePCR Import' }));
    expect(screen.getByRole('button', { name: 'Test Generic ePCR Import' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Test Slack' })).toBeEnabled();

    finishTest({ success: false, message: 'The import endpoint did not answer' });
    expect(await screen.findByText('Failing')).toBeInTheDocument();
    expect(mockGetIntegrations).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Test Generic ePCR Import' })).toBeEnabled();
  });

  it('leaves the next dialog open when a save answers after its own dialog was closed', async () => {
    const user = userEvent.setup();
    let finishConnect: (value: unknown) => void = () => undefined;
    mockConnectIntegration.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishConnect = resolve;
        })
    );
    renderPage();
    await screen.findByText('Slack');

    await user.click(within(screen.getByTestId('integration-card-slack')).getByText('Connect'));
    await user.click(screen.getByTestId('connect-submit'));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(within(screen.getByTestId('integration-card-nws-weather')).getByText('Connect'));
    await user.type(screen.getByLabelText('NWS Zone ID'), 'vaz054');

    finishConnect({ ...(mockIntegrations[0] ?? {}), status: 'connected', enabled: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Slack connected'));

    expect(screen.getByRole('dialog', { name: 'Connect NWS Weather Alerts' })).toBeInTheDocument();
    expect(screen.getByLabelText('NWS Zone ID')).toHaveValue('VAZ054');
  });

  it('keeps the newest list when an older load answers last', async () => {
    let finishFirst: (value: unknown) => void = () => undefined;
    mockGetIntegrations
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockResolvedValue([salesforceConnected]);
    // The OAuth return leg loads again beside the mount's load.
    renderAt('/integrations?salesforce=connected');

    expect(await screen.findByText('Salesforce')).toBeInTheDocument();
    finishFirst(mockIntegrations);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByText('Salesforce')).toBeInTheDocument();
    expect(screen.queryByText('Generic ePCR Import')).not.toBeInTheDocument();
  });
});

describe('IntegrationsPage — app review pass 9', () => {
  beforeEach(() => {
    mockGetIntegrations.mockReset();
    mockConnectIntegration.mockReset();
    mockCheckPermission.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    mockGetIntegrations.mockResolvedValue(mockIntegrations);
    mockCheckPermission.mockReturnValue(true);
  });

  it("shows one integration's pending save only on that integration's dialog", async () => {
    const user = userEvent.setup();
    let finishConnect: (value: unknown) => void = () => undefined;
    mockConnectIntegration.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishConnect = resolve;
        })
    );
    renderPage();
    await screen.findByText('Slack');

    await user.click(within(screen.getByTestId('integration-card-slack')).getByText('Connect'));
    await user.click(screen.getByTestId('connect-submit'));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(within(screen.getByTestId('integration-card-nws-weather')).getByText('Connect'));
    expect(screen.getByTestId('connect-submit')).toHaveTextContent(/^Connect$/);
    expect(screen.getByTestId('connect-submit')).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // Slack's own save is still in flight, and its dialog says so.
    await user.click(within(screen.getByTestId('integration-card-slack')).getByText('Connect'));
    expect(screen.getByTestId('connect-submit')).toHaveTextContent('Connecting…');
    expect(screen.getByTestId('connect-submit')).toBeDisabled();

    finishConnect({ ...(mockIntegrations[0] ?? {}), status: 'connected', enabled: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Slack connected'));
  });
});

describe('IntegrationsPage — what the cards promise and can change', () => {
  const connected = (integration_type: string, name: string, config: Record<string, unknown> = {}) => ({
    id: `int-${integration_type}`,
    organization_id: 'org-1',
    integration_type,
    name,
    description: 'A connected integration',
    category: 'Messaging',
    status: 'connected' as const,
    config,
    enabled: true,
    contains_phi: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  const openSettings = async (name: string) => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: `${name} settings` }));
    return { user, dialog: await screen.findByRole('dialog', { name: `${name} settings` }) };
  };

  beforeEach(() => {
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockGetIntegrations.mockReset();
    mockUpdateIntegration.mockReset();
    mockSalesforcePullContacts.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('does not advertise what no integration does', async () => {
    mockGetIntegrations.mockResolvedValue([
      connected('slack', 'Slack'),
      connected('discord', 'Discord'),
      connected('salesforce', 'Salesforce'),
      connected('calcom', 'Cal.com'),
    ]);
    renderPage();
    await screen.findByTestId('integration-card-slack');

    for (const claim of [
      'Training reminders',
      'Custom channels',
      'Event reminders',
      'Duty alerts',
      'Donor management',
      'Booking sync',
    ]) {
      expect(screen.queryByText(claim)).not.toBeInTheDocument();
    }
  });

  it('changes the weather notices without disconnecting', async () => {
    const weather = connected('nws-weather', 'NWS Weather Alerts', { zone_id: 'VAC059', notify_banner: true });
    mockGetIntegrations.mockResolvedValue([weather]);
    mockUpdateIntegration.mockResolvedValue(weather);
    const { user, dialog } = await openSettings('NWS Weather Alerts');

    await user.click(within(dialog).getByLabelText(/^Email when an alert is issued/));
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));

    expect(mockUpdateIntegration).toHaveBeenCalledWith('int-nws-weather', {
      zone_id: 'VAC059',
      notify_banner: true,
      notify_bell: true,
      notify_email: true,
    });
  });

  it.each([
    ['slack', 'Slack'],
    ['discord', 'Discord'],
    ['microsoft-teams', 'Microsoft Teams'],
  ])('replaces the %s webhook address without disconnecting', async (type, name) => {
    mockGetIntegrations.mockResolvedValue([connected(type, name)]);
    mockUpdateIntegration.mockResolvedValue(connected(type, name));
    const { user, dialog } = await openSettings(name);

    expect(within(dialog).getByText(/Leave it blank to keep the saved address/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Webhook URL'), 'https://hooks.example.com/new');
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));

    expect(mockUpdateIntegration).toHaveBeenCalledWith(`int-${type}`, {
      webhook_url: 'https://hooks.example.com/new',
    });
  });

  it('takes the secret the Salesforce webhook is refused without', async () => {
    const salesforce = connected('salesforce', 'Salesforce', { instance_url: 'https://acme.my.salesforce.com' });
    mockGetIntegrations.mockResolvedValue([salesforce]);
    mockUpdateIntegration.mockResolvedValue(salesforce);
    const { user, dialog } = await openSettings('Salesforce');

    expect(dialog).toHaveTextContent('/api/public/v1/webhooks/salesforce/int-salesforce');
    await user.type(within(dialog).getByLabelText('Webhook Secret (optional)'), 's3cret');
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));

    expect(mockUpdateIntegration).toHaveBeenCalledWith(
      'int-salesforce',
      expect.objectContaining({ webhook_secret: 's3cret' })
    );
  });

  it('clears a PayPal webhook ID that was emptied', async () => {
    const paypal = connected('paypal', 'PayPal', { environment: 'live', webhook_id: '8SR123' });
    mockGetIntegrations.mockResolvedValue([paypal]);
    mockUpdateIntegration.mockResolvedValue(paypal);
    const { user, dialog } = await openSettings('PayPal');

    await user.clear(within(dialog).getByLabelText('Webhook ID'));
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));

    expect(mockUpdateIntegration).toHaveBeenCalledWith('int-paypal', expect.objectContaining({ webhook_id: '' }));
  });

  it.each([
    [
      { count: 1, inbound_enabled: true, updated: 1, unmatched: 0, failed: 0 },
      'Pulled 1 contact: 1 member updated, 0 unmatched.',
    ],
    [
      { count: 3, inbound_enabled: true, updated: 2, unmatched: 0, failed: 1 },
      'Pulled 3 contacts: 2 members updated, 0 unmatched, 1 could not be applied.',
    ],
    [
      { count: 1, inbound_enabled: false, updated: 0, unmatched: 0, failed: 0 },
      'Pulled 1 contact but applied nothing. Set sync direction to Pull or Bidirectional to update members.',
    ],
    [
      { count: 0, inbound_enabled: true, updated: 0, unmatched: 0, failed: 0 },
      'No contacts have changed in Salesforce since the last pull.',
    ],
  ])('reports what a contact pull did: %o', async (result, message) => {
    mockGetIntegrations.mockResolvedValue([connected('salesforce', 'Salesforce')]);
    mockSalesforcePullContacts.mockResolvedValue(result);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Sync' }));
    await user.click(screen.getByRole('button', { name: /Contacts . Members/ }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message));
  });

  it.each([
    [0, 'Client secret expires today'],
    [-1, 'Client secret expired'],
  ])('says where the client secret stands at %i days', async (days, text) => {
    mockGetIntegrations.mockResolvedValue([
      { ...connected('microsoft-365', 'Microsoft 365'), credential_expiring: true, credential_days_left: days },
    ]);
    renderPage();

    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
