import React, { useState, useEffect, useCallback, useRef } from 'react';
import { DialogPanel } from '../components/ux/DialogPanel';
import { FormField } from '../components/ux/FormField';
import { McpServiceKeyPanel } from '../components/integrations/McpServiceKeyPanel';
import { McpOAuthPanel } from '../components/integrations/McpOAuthPanel';
import { IcalFeedPanel } from '../components/integrations/IcalFeedPanel';
import { CalendarPublishPanel } from '../components/integrations/CalendarPublishPanel';
import {
  CALENDAR_PROVIDERS,
  calendarConnectError,
  calendarProviderFor,
} from '../components/integrations/calendarProviders';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router';
import {
  History,
  Plug,
  Calendar,
  MessageSquare,
  Database,
  Search,
  Check,
  X,
  AlertCircle,
  Settings,
  Wifi,
  AlertTriangle,
  Link,
  Loader2,
  CloudSun,
  FileText,
  Bell,
  Globe,
  MapPin,
  Zap,
  Radio,
  Heart,
  Shield,
  Stethoscope,
  Clipboard,
  Award,
  Activity,
  Send,
  Users,
  RefreshCw,
  Upload,
  Download,
  ListChecks,
  Eye,
  ExternalLink,
  CheckCircle2,
  XCircle,
  FileSignature,
  CalendarClock,
  Wallet,
  CreditCard,
  HandCoins,
  KeyRound,
  Bot,
  Mail,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthStore } from '../stores/authStore';
import {
  integrationsService,
  type IntegrationConfig,
  type SalesforceReadiness,
  type SalesforcePreviewResult,
  type CalcomBooking,
  type GoogleWorkspaceLinkResult,
  type GoogleWorkspaceAttentionItem,
} from '../services/api';
import type { McpStatus } from '../services/adminServices';
import { driveFolderId, isDriveFolderId } from '../utils/driveFolderId';
import { getErrorMessage } from '../utils/errorHandling';
import { ConnectionStatus, EventType } from '../constants/enums';
import { getEventTypeLabel } from '../utils/eventHelpers';
import { formatDateTime } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { useConfirm } from '../contexts/ConfirmContext';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { MySQLDatabaseForm } from './integrations/outsideDatabase/MySQLDatabaseForm';
import {
  MYSQL_DATABASE_TYPE,
  mysqlConfigFromForm,
  mysqlFormFrom,
  mysqlNeedsPassword,
} from './integrations/outsideDatabase/mysqlDatabaseConfig';

/** The events a Generic Webhook can be sent (backend WEBHOOK_EVENT_TYPES). */
const WEBHOOK_EVENT_OPTIONS = [
  { value: 'event.created', label: 'An event is created' },
  { value: 'shift.created', label: 'A shift is created' },
] as const;

/** Whether a stored choice names only events that are no longer sent. */
const sendsNoWebhookEvent = (chosen: unknown): boolean =>
  Array.isArray(chosen) &&
  chosen.length > 0 &&
  !chosen.some((name) => WEBHOOK_EVENT_OPTIONS.some((option) => option.value === name));

/** Event types the department feed can be limited to (backend EventType). */
const ICAL_EVENT_TYPE_OPTIONS: readonly EventType[] = Object.values(EventType);

// UI metadata for integration types (icons, colors)
const INTEGRATION_UI: Record<string, { icon: React.ReactNode; color: string; bgColor: string; features: string[] }> = {
  'google-calendar': {
    icon: <Calendar className="h-6 w-6" />,
    color: 'text-blue-700 dark:text-blue-400',
    bgColor: 'bg-blue-500/10',
    features: ['One-way publishing', 'Dedicated department calendar', 'Members subscribe'],
  },
  outlook: {
    icon: <Calendar className="h-6 w-6" />,
    color: 'text-sky-700 dark:text-sky-400',
    bgColor: 'bg-sky-500/10',
    features: ['One-way publishing', 'Dedicated department calendar', 'Members subscribe'],
  },
  slack: {
    icon: <MessageSquare className="h-6 w-6" />,
    color: 'text-purple-700 dark:text-purple-400',
    bgColor: 'bg-purple-500/10',
    features: ['New event alerts', 'New shift alerts', 'One channel per webhook'],
  },
  discord: {
    icon: <MessageSquare className="h-6 w-6" />,
    color: 'text-indigo-700 dark:text-indigo-400',
    bgColor: 'bg-indigo-500/10',
    features: ['New event alerts', 'New shift alerts', 'One channel per webhook'],
  },
  'csv-import': {
    icon: <Database className="h-6 w-6" />,
    color: 'text-emerald-700 dark:text-emerald-400',
    bgColor: 'bg-emerald-500/10',
    features: ['Member import', 'Training export', 'Inventory export'],
  },
  'mysql-database': {
    icon: <Database className="h-6 w-6" />,
    color: 'text-sky-700 dark:text-sky-400',
    bgColor: 'bg-sky-500/10',
    features: ['Reads only', 'Encrypted connection', 'For running two systems at once'],
  },
  'historical-import': {
    icon: <History className="h-6 w-6" />,
    color: 'text-emerald-700 dark:text-emerald-400',
    bgColor: 'bg-emerald-500/10',
    features: ['Shifts and on-call time', 'Training and admin hours', 'Never adds a row twice'],
  },
  ical: {
    icon: <Link className="h-6 w-6" />,
    color: 'text-orange-700 dark:text-orange-400',
    bgColor: 'bg-orange-500/10',
    features: ['Department events feed', 'Works in any calendar app', 'Resettable link'],
  },
  'microsoft-teams': {
    icon: <MessageSquare className="h-6 w-6" />,
    color: 'text-blue-700 dark:text-blue-400',
    bgColor: 'bg-blue-500/10',
    features: ['Adaptive Cards', 'Channel notifications', 'Event alerts'],
  },
  'nws-weather': {
    icon: <CloudSun className="h-6 w-6" />,
    color: 'text-amber-700 dark:text-amber-400',
    bgColor: 'bg-amber-500/10',
    features: ['Tornado alerts', 'Flood warnings', 'Fire weather'],
  },
  'nfirs-export': {
    icon: <FileText className="h-6 w-6" />,
    color: 'text-red-700 dark:text-red-400',
    bgColor: 'bg-red-500/10',
    features: ['NFIRS 5.0 format', 'State reporting', 'Incident data'],
  },
  'generic-webhook': {
    icon: <Globe className="h-6 w-6" />,
    color: 'text-cyan-700 dark:text-cyan-400',
    bgColor: 'bg-cyan-500/10',
    features: ['HMAC signatures', 'Custom events', 'Retry logic'],
  },
  'epcr-import': {
    icon: <Clipboard className="h-6 w-6" />,
    color: 'text-rose-700 dark:text-rose-400',
    bgColor: 'bg-rose-500/10',
    features: ['CSV import', 'NEMSIS XML', 'Any vendor'],
  },
  'nemsis-export': {
    icon: <FileText className="h-6 w-6" />,
    color: 'text-rose-700 dark:text-rose-400',
    bgColor: 'bg-rose-500/10',
    features: ['NEMSIS 3.5', 'Response module', 'State EMS reporting'],
  },
  salesforce: {
    icon: <Users className="h-6 w-6" />,
    color: 'text-blue-700 dark:text-blue-400',
    bgColor: 'bg-blue-500/10',
    features: ['Contact sync', 'Event push', 'Training push', 'Bidirectional sync'],
  },
  'nfc-id-cards': {
    icon: <CreditCard className="h-6 w-6" />,
    color: 'text-teal-700 dark:text-teal-400',
    bgColor: 'bg-teal-500/10',
    features: ['Tap to check in', 'Officer-issued cards', 'Shifts, meetings & admin hours'],
  },
  documenso: {
    icon: <FileSignature className="h-6 w-6" />,
    color: 'text-yellow-700 dark:text-yellow-400',
    bgColor: 'bg-yellow-500/10',
    features: ['E-signatures', 'Self-hostable', 'Open source'],
  },
  calcom: {
    icon: <CalendarClock className="h-6 w-6" />,
    color: 'text-slate-700 dark:text-slate-300',
    bgColor: 'bg-slate-500/10',
    features: ['Upcoming bookings', 'Interviews', 'Self-hostable'],
  },
  paypal: {
    icon: <Wallet className="h-6 w-6" />,
    color: 'text-indigo-700 dark:text-indigo-400',
    bgColor: 'bg-indigo-500/10',
    features: ['Store payment matching', 'Auto-settles orders', 'Business account'],
  },
  zeffy: {
    icon: <HandCoins className="h-6 w-6" />,
    color: 'text-teal-700 dark:text-teal-400',
    bgColor: 'bg-teal-500/10',
    features: ['Donations, tickets & memberships', 'Refunds followed', 'Read-only'],
  },
  'google-workspace': {
    icon: <Mail className="h-6 w-6" />,
    color: 'text-emerald-700 dark:text-emerald-400',
    bgColor: 'bg-emerald-500/10',
    features: ['Account per new member', 'Org unit & groups', 'Administrator only'],
  },
  'microsoft-365': {
    icon: <Users className="h-6 w-6" />,
    color: 'text-sky-700 dark:text-sky-400',
    bgColor: 'bg-sky-500/10',
    features: ['Account per new member', 'License & groups', 'Administrator only'],
  },
  'claude-mcp': {
    icon: <Bot className="h-6 w-6" />,
    color: 'text-orange-700 dark:text-orange-400',
    bgColor: 'bg-orange-500/10',
    features: ['Read-only by default', 'No personal information', 'One service key per department'],
  },
  active911: {
    icon: <Radio className="h-6 w-6" />,
    color: 'text-red-700 dark:text-red-400',
    bgColor: 'bg-red-500/10',
    features: ['Dispatch alerts', 'Mapping', 'Paging'],
  },
  'google-maps': {
    icon: <MapPin className="h-6 w-6" />,
    color: 'text-green-700 dark:text-green-400',
    bgColor: 'bg-green-500/10',
    features: ['Hydrant mapping', 'Pre-plans', 'Routing'],
  },
  zapier: {
    icon: <Zap className="h-6 w-6" />,
    color: 'text-orange-700 dark:text-orange-400',
    bgColor: 'bg-orange-500/10',
    features: ['5,000+ apps', 'No-code', 'Workflows'],
  },
  whatsapp: {
    icon: <Send className="h-6 w-6" />,
    color: 'text-green-700 dark:text-green-400',
    bgColor: 'bg-green-500/10',
    features: ['Notifications', 'International', 'Group messages'],
  },
  imagetrend: {
    icon: <Stethoscope className="h-6 w-6" />,
    color: 'text-teal-700 dark:text-teal-400',
    bgColor: 'bg-teal-500/10',
    features: ['ePCR sync', 'Run reports', 'API required'],
  },
  'eso-solutions': {
    icon: <Stethoscope className="h-6 w-6" />,
    color: 'text-teal-700 dark:text-teal-400',
    bgColor: 'bg-teal-500/10',
    features: ['ePCR data', 'RMS exchange', 'API required'],
  },
  nremt: {
    icon: <Award className="h-6 w-6" />,
    color: 'text-blue-700 dark:text-blue-400',
    bgColor: 'bg-blue-500/10',
    features: ['Certification check', 'Status verify', 'Pending API'],
  },
  firstwatch: {
    icon: <Activity className="h-6 w-6" />,
    color: 'text-violet-700 dark:text-violet-400',
    bgColor: 'bg-violet-500/10',
    features: ['Clinical QA', 'Analytics', 'Vendor partnership'],
  },
  'pulse-point': {
    icon: <Heart className="h-6 w-6" />,
    color: 'text-red-700 dark:text-red-400',
    bgColor: 'bg-red-500/10',
    features: ['CPR alerts', 'AED locations', 'Citizen responder'],
  },
};

const DEFAULT_UI = {
  icon: <Plug className="h-6 w-6" />,
  color: 'text-theme-text-muted',
  bgColor: 'bg-theme-surface-secondary',
  features: [] as string[],
};

// Listed with the integrations, but not one of the department's stored ones:
// there is nothing to connect, and it opens to its own permission rather than
// integrations.manage.
const HISTORICAL_IMPORT: IntegrationConfig = {
  id: 'historical-import',
  organization_id: '',
  integration_type: 'historical-import',
  name: 'Historical Data Import',
  description:
    'Bring in shifts, on-call time, training and administrative hours members logged in a previous system, from a CSV export.',
  category: 'Data',
  status: 'available',
  config: {},
  enabled: false,
  contains_phi: false,
  created_at: '',
  updated_at: '',
};

// Category icon mapping for filter buttons
const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  Calendar: <Calendar className="h-3.5 w-3.5" />,
  Messaging: <MessageSquare className="h-3.5 w-3.5" />,
  Data: <Database className="h-3.5 w-3.5" />,
  Safety: <Shield className="h-3.5 w-3.5" />,
  Reporting: <FileText className="h-3.5 w-3.5" />,
  EMS: <Stethoscope className="h-3.5 w-3.5" />,
  Dispatch: <Radio className="h-3.5 w-3.5" />,
  Automation: <Zap className="h-3.5 w-3.5" />,
  Mapping: <MapPin className="h-3.5 w-3.5" />,
  CRM: <Users className="h-3.5 w-3.5" />,
  Documents: <FileSignature className="h-3.5 w-3.5" />,
  Scheduling: <CalendarClock className="h-3.5 w-3.5" />,
  Payments: <Wallet className="h-3.5 w-3.5" />,
  'Access Control': <KeyRound className="h-3.5 w-3.5" />,
  'AI Assistants': <Bot className="h-3.5 w-3.5" />,
};

type CategoryFilter =
  | 'all'
  | 'Calendar'
  | 'Messaging'
  | 'Data'
  | 'CRM'
  | 'Safety'
  | 'Reporting'
  | 'EMS'
  | 'Dispatch'
  | 'Automation'
  | 'Mapping'
  | 'Documents'
  | 'Scheduling'
  | 'Payments'
  | 'Access Control'
  | 'AI Assistants';

const ALL_CATEGORIES: CategoryFilter[] = [
  'all',
  'Calendar',
  'Messaging',
  'Data',
  'CRM',
  'Safety',
  'Reporting',
  'EMS',
  'Dispatch',
  'Automation',
  'Mapping',
  'Documents',
  'Scheduling',
  'Payments',
  'Access Control',
  'AI Assistants',
];

// Integration types that need webhook URL config
const WEBHOOK_TYPES = new Set(['slack', 'discord', 'microsoft-teams']);
// Integration types that need specific config forms
const CONFIG_TYPES = new Set([
  'nws-weather',
  'nfirs-export',
  'nemsis-export',
  'generic-webhook',
  'epcr-import',
  'ical',
  'salesforce',
  'documenso',
  'calcom',
  'paypal',
  'zeffy',
  'claude-mcp',
  'google-workspace',
  'microsoft-365',
  'mysql-database',
]);

// Connected by a provider sign-in rather than a form: the card body
// (CalendarPublishPanel) carries its own Connect and Disconnect buttons.
const OAUTH_PANEL_TYPES = new Set(CALENDAR_PROVIDERS.map((p) => p.integrationType));

// The directories that give converted members an account. Either one's
// credential can create accounts anywhere in the department's domain, so the
// backend requires admin.access on top of integrations.manage to connect,
// change or disconnect it; and only one is connected at a time.
const DIRECTORY_VENDORS: Record<string, string> = {
  'google-workspace': 'Google',
  'microsoft-365': 'Microsoft',
};
const ADMIN_ONLY_TYPES = new Set(Object.keys(DIRECTORY_VENDORS));
const isDirectory = (integrationType: string): boolean => integrationType in DIRECTORY_VENDORS;

/**
 * Entries that are features of The Logbook itself rather than links to an
 * outside service.
 *
 * There is no account to connect and no round trip to test: the card is an
 * organization-level switch, so it reads Activate/Deactivate. NFC ID Cards is
 * one — turning it on is what lets an officer issue a card and a station read
 * it — and `test_integration_connection` on the backend has no case for it, so
 * offering Test here only ever produced an error toast.
 */
const ACTIVATION_TYPES = new Set(['nfc-id-cards']);

const isActivation = (integrationType: string): boolean => ACTIVATION_TYPES.has(integrationType);

// The return leg's ?salesforce_error= is not ours to print: the callback
// passes Salesforce's own `error` parameter through, and anyone can send an
// officer a link to /integrations with whatever text they like in it. So the
// toast is chosen from codes we know, never echoed.
const SALESFORCE_CONNECT_ERRORS: Record<string, string> = {
  access_denied: 'Salesforce sign-in was cancelled or refused. Connect again to retry.',
  invalid_state: 'The sign-in took too long or was finished in another browser. Connect again to retry.',
  settings_changed: 'The Salesforce settings were changed during the sign-in. Connect again to use the new ones.',
  expired_state: 'The sign-in took too long. Connect again to retry.',
  not_authorized: 'Your access to manage integrations changed before the sign-in finished, so nothing was connected.',
};
const salesforceConnectError = (code: string): string =>
  SALESFORCE_CONNECT_ERRORS[code] ??
  "Salesforce did not complete the connection. Connect again, and check the Connected App's settings if it fails again.";

const inputClass = 'form-input';
const labelClass = 'form-label';
// A field Settings shows but will not change (Salesforce's org), so it does not
// read as one that is waiting to be edited.
const lockedFieldClass = 'bg-theme-surface-secondary text-theme-text-secondary cursor-not-allowed';

// Public inbound-webhook URL a department pastes into the provider's dashboard
// so its events reach us: Documenso/Cal.com advance a prospect's pipeline stage,
// PayPal settles a store order, Zeffy records a fundraising payment, Salesforce
// updates a member's contact details.
const webhookCallbackUrl = (
  provider: 'documenso' | 'calcom' | 'paypal' | 'zeffy' | 'salesforce',
  integrationId: string
): string => `${window.location.origin}/api/public/v1/webhooks/${provider}/${integrationId}`;

// The members a link run leaves alone, and why, in one sentence each.
const describeGoogleLinkSkips = (result: GoogleWorkspaceLinkResult): string => {
  const parts = [
    result.already_linked > 0 && `${result.already_linked} already linked`,
    result.unfinished > 0 && `${result.unfinished} whose account setup is unfinished (retry from their profile)`,
    result.not_in_google > 0 && `${result.not_in_google} with no account at their address`,
    result.off_domain > 0 && `${result.off_domain} with an email outside the domain`,
    result.departed > 0 && `${result.departed} who have already left`,
    result.account_in_use > 0 && `${result.account_in_use} whose account is still recorded for another member`,
  ].filter((part): part is string => typeof part === 'string');
  return parts.length > 0 ? `Skipped: ${parts.join(', ')}.` : '';
};

const IntegrationsPage: React.FC = () => {
  const { checkPermission } = useAuthStore();
  const canManage = checkPermission('integrations.manage');
  // A delegated key manager holds the key permission alongside the screen's
  // own gate, not necessarily integrations.manage; the key panel is theirs too.
  const canIssueKeys = checkPermission('integrations.mcp_keys');
  // IT administrator only by default, like the MCP keys: an import writes years
  // of every member's hours in one pass.
  const canImportHistory = checkPermission('integrations.historical_import');
  const isOrgAdmin = checkPermission('admin.access');
  const canChange = (integrationType: string): boolean =>
    canManage && (!ADMIN_ONLY_TYPES.has(integrationType) || isOrgAdmin);
  const location = useLocation();
  const navigate = useNavigate();
  const tz = useTimezone();

  const [integrations, setIntegrations] = useState<IntegrationConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [showConnectModal, setShowConnectModal] = useState<string | null>(null);
  // Per integration, like the Test buttons: a save still in flight for a
  // closed dialog must not show as busy on the next integration's dialog.
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(() => new Set());
  const connecting = showConnectModal !== null && savingIds.has(showConnectModal);
  const setSaving = (integrationId: string, saving: boolean) => {
    setSavingIds((prev) => {
      const next = new Set(prev);
      if (saving) next.add(integrationId);
      else next.delete(integrationId);
      return next;
    });
  };
  // Which dialog is open when a save answers. The dialog can be closed while
  // the save is in flight and another integration's opened, and closing and
  // resetting then would discard that second form.
  const openModalRef = useRef<string | null>(null);
  useEffect(() => {
    openModalRef.current = showConnectModal;
  }, [showConnectModal]);
  // Per card: one integration's test must not hold every other Test button.
  const [testingIds, setTestingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [syncing, setSyncing] = useState<string | null>(null);
  const [showSyncPanel, setShowSyncPanel] = useState(false);
  const [showBookingsPanel, setShowBookingsPanel] = useState(false);
  const [calcomBookings, setCalcomBookings] = useState<CalcomBooking[] | null>(null);
  const [bookingsFailed, setBookingsFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingBookings, setLoadingBookings] = useState(false);

  // Salesforce readiness / preview panel state
  const [readiness, setReadiness] = useState<SalesforceReadiness | null>(null);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const [preview, setPreview] = useState<SalesforcePreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [switchingSfAuth, setSwitchingSfAuth] = useState(false);
  const { confirm } = useConfirm();

  // Config form state
  const [webhookUrl, setWebhookUrl] = useState('');
  const [zoneId, setZoneId] = useState('');
  // How members hear about a weather alert; the department chooses.
  const [weatherBanner, setWeatherBanner] = useState(true);
  const [weatherBell, setWeatherBell] = useState(true);
  const [weatherEmail, setWeatherEmail] = useState(false);
  const [stateCode, setStateCode] = useState('');
  const [fdid, setFdid] = useState('');
  const [agencyId, setAgencyId] = useState('');
  const [genericWebhookUrl, setGenericWebhookUrl] = useState('');
  const [genericWebhookSecret, setGenericWebhookSecret] = useState('');
  /** Events the Generic Webhook is sent; none ticked means all of them. */
  const [webhookEventTypes, setWebhookEventTypes] = useState<string[]>([]);
  // Sent only once changed: an empty list means every event, which a webhook
  // whose only event was retired never chose.
  const [webhookEventTypesChanged, setWebhookEventTypesChanged] = useState(false);
  const [webhookSendsNothing, setWebhookSendsNothing] = useState(false);
  const [importFormat, setImportFormat] = useState('csv');
  const [sfInstanceUrl, setSfInstanceUrl] = useState('');
  const [sfClientId, setSfClientId] = useState('');
  const [sfClientSecret, setSfClientSecret] = useState('');
  const [sfRefreshToken, setSfRefreshToken] = useState('');
  const [sfWebhookSecret, setSfWebhookSecret] = useState('');
  const [sfEnvironment, setSfEnvironment] = useState('production');
  const [sfSyncDirection, setSfSyncDirection] = useState('push');
  const [sfMatchStrategy, setSfMatchStrategy] = useState('email');
  const [sfGracefulFields, setSfGracefulFields] = useState(true);
  const [sfAutoSync, setSfAutoSync] = useState(false);
  const [documensoBaseUrl, setDocumensoBaseUrl] = useState('');
  const [documensoApiToken, setDocumensoApiToken] = useState('');
  const [documensoWebhookSecret, setDocumensoWebhookSecret] = useState('');
  const [calcomBaseUrl, setCalcomBaseUrl] = useState('');
  const [calcomApiKey, setCalcomApiKey] = useState('');
  const [calcomWebhookSecret, setCalcomWebhookSecret] = useState('');
  const [paypalEnvironment, setPaypalEnvironment] = useState('sandbox');
  const [paypalClientId, setPaypalClientId] = useState('');
  const [paypalClientSecret, setPaypalClientSecret] = useState('');
  const [paypalWebhookId, setPaypalWebhookId] = useState('');
  const [paypalAutoApply, setPaypalAutoApply] = useState(true);
  const [paypalMeUrl, setPaypalMeUrl] = useState('');
  const [paypalAccountEmail, setPaypalAccountEmail] = useState('');
  const [mysqlForm, setMysqlForm] = useState(() => mysqlFormFrom({}));
  const [zeffyApiKey, setZeffyApiKey] = useState('');
  const [zeffyWebhookSecret, setZeffyWebhookSecret] = useState('');
  const [mcpAccessMode, setMcpAccessMode] = useState<'read_only' | 'read_write'>('read_only');
  const [mcpExposeFinance, setMcpExposeFinance] = useState(false);
  const [mcpExposeMedical, setMcpExposeMedical] = useState(false);
  const [mcpExposeFullSchedule, setMcpExposeFullSchedule] = useState(false);
  const [mcpExposeMedicalSupplies, setMcpExposeMedicalSupplies] = useState(false);
  const [mcpOauthEnabled, setMcpOauthEnabled] = useState(false);
  const [icalEventTypes, setIcalEventTypes] = useState<string[]>([]);
  const [icalIncludeShifts, setIcalIncludeShifts] = useState(false);
  const [icalOutreachDetails, setIcalOutreachDetails] = useState(false);
  const [gwsServiceAccountKey, setGwsServiceAccountKey] = useState('');
  const [gwsKeyFileName, setGwsKeyFileName] = useState('');
  const [gwsAdminEmail, setGwsAdminEmail] = useState('');
  const [gwsDomain, setGwsDomain] = useState('');
  const [gwsOrgUnitPath, setGwsOrgUnitPath] = useState('/');
  const [gwsGroups, setGwsGroups] = useState('');
  const [gwsSheetsFolder, setGwsSheetsFolder] = useState('');
  const gwsSheetsFolderId = driveFolderId(gwsSheetsFolder);
  const gwsSheetsFolderError =
    gwsSheetsFolderId !== null && !isDriveFolderId(gwsSheetsFolderId)
      ? "Not a Drive folder ID. Paste the folder's ID or its drive.google.com/drive/folders/… address. Until this is fixed, the saved folder is kept and your other changes still save."
      : null;
  const [msTenantId, setMsTenantId] = useState('');
  const [msClientId, setMsClientId] = useState('');
  const [msClientSecret, setMsClientSecret] = useState('');
  const [msDomain, setMsDomain] = useState('');
  const [msUsageLocation, setMsUsageLocation] = useState('US');
  const [msLicenseSkuId, setMsLicenseSkuId] = useState('');
  const [msGroups, setMsGroups] = useState('');
  const [msSecretExpiresOn, setMsSecretExpiresOn] = useState('');
  // Shared by Google Workspace and Microsoft 365: only one form is open at once.
  const [suspendOnRetirement, setSuspendOnRetirement] = useState(false);
  // The connect form doubles as the settings form for a connected Claude
  // (MCP) integration. Reconnecting is not an option there: disconnect
  // revokes the service key and ends every member connection.
  const [editingSettings, setEditingSettings] = useState(false);
  // Bumped after a settings save so the member sign-in panel re-reads its
  // status without remounting, which would drop a client secret it is
  // still showing.
  const [mcpConfigVersion, setMcpConfigVersion] = useState(0);
  const [showMcpPanel, setShowMcpPanel] = useState(false);
  // While the panel is issuing or revoking a key its response carries the
  // one-time plaintext; closing it then would lose the only copy.
  const [mcpPanelBusy, setMcpPanelBusy] = useState(false);
  // A newly registered OAuth client's secret is shown once, so that panel
  // holds the same controls the key panel does while its request runs.
  const [mcpOAuthBusy, setMcpOAuthBusy] = useState(false);
  const mcpBusy = mcpPanelBusy || mcpOAuthBusy;
  const toggleMcpPanel = () => {
    if (mcpBusy) return;
    setShowMcpPanel((open) => !open);
  };
  // A delegated key manager cannot list integrations (that needs
  // integrations.manage), so the Claude (MCP) card never renders for them.
  // The status endpoint accepts their permission; it decides whether the
  // service key card is shown instead.
  const [delegatedMcp, setDelegatedMcp] = useState<McpStatus | null>(null);
  // Set when that status request fails. Without it a transient failure
  // leaves the page on the generic empty state with no way back to the key
  // panel short of a full reload.
  const [delegatedMcpError, setDelegatedMcpError] = useState<string | null>(null);
  const [delegatedMcpAttempt, setDelegatedMcpAttempt] = useState(0);

  // Several loads can overlap (mount, the OAuth return leg, a finished
  // Test); only the newest may write, or an older answer lands last.
  const loadSeq = useRef(0);
  const loadIntegrations = useCallback(async () => {
    // Listing integrations needs integrations.manage; a delegated key
    // manager (key permission without it) would only ever get a 403 and an
    // error toast, so they are not sent to it — the status endpoint decides
    // what they see instead.
    if (!canManage && canIssueKeys) {
      setLoading(false);
      return;
    }
    const seq = ++loadSeq.current;
    try {
      const data = await integrationsService.getIntegrations();
      if (seq !== loadSeq.current) return;
      setIntegrations(data);
      setLoadFailed(false);
    } catch {
      if (seq !== loadSeq.current) return;
      // Left as an empty list, a failure read "No integrations match your
      // search" with nothing to retry.
      setLoadFailed(true);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [canManage, canIssueKeys]);

  useEffect(() => {
    if (canManage || !canIssueKeys) return;
    let cancelled = false;
    void integrationsService
      .getMcpStatus()
      .then((status) => {
        if (cancelled) return;
        setDelegatedMcp(status);
        setDelegatedMcpError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setDelegatedMcp(null);
        setDelegatedMcpError(getErrorMessage(err, 'Failed to load the Claude (MCP) status'));
      });
    return () => {
      cancelled = true;
    };
  }, [canManage, canIssueKeys, delegatedMcpAttempt]);

  useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  // Handle the return leg of the Salesforce OAuth redirect. The backend sends
  // the browser back to /integrations?salesforce=connected (or
  // ?salesforce_error=<code>); surface the outcome, refresh, and strip the param
  // so a page refresh does not re-trigger the toast.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const connected = params.get('salesforce');
    const sfError = params.get('salesforce_error');
    if (connected === 'connected') {
      toast.success('Salesforce connected');
      setShowConnectModal(null);
      void loadIntegrations();
      void navigate('/integrations', { replace: true });
    } else if (sfError) {
      toast.error(salesforceConnectError(sfError));
      void navigate('/integrations', { replace: true });
    }
  }, [location.search, navigate, loadIntegrations]);

  // The same return leg for the calendar cards: ?google_calendar=connected,
  // ?outlook_calendar_error=<code> and so on. The list loads on mount, so it
  // already shows the new connection.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    for (const provider of CALENDAR_PROVIDERS) {
      const errorCode = params.get(`${provider.queryKey}_error`);
      if (params.get(provider.queryKey) === 'connected') {
        toast.success(`${provider.name} connected. Events will appear in the new calendar within a few minutes.`);
      } else if (errorCode) {
        toast.error(`${provider.name} was not connected. ${calendarConnectError(provider, errorCode)}`);
      } else {
        continue;
      }
      void navigate('/integrations', { replace: true });
      return;
    }
  }, [location.search, navigate]);

  const getUI = (type: string) => INTEGRATION_UI[type] ?? DEFAULT_UI;

  // The server lists the stored integrations by name; the import joins them in
  // that order.
  const listedIntegrations = canImportHistory
    ? [...integrations, HISTORICAL_IMPORT].sort((a, b) => a.name.localeCompare(b.name))
    : integrations;

  const filteredIntegrations = listedIntegrations.filter((i) => {
    const matchesSearch =
      i.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (i.description ?? '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === 'all' || i.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  // Derive visible categories from actual data
  const visibleCategories = ALL_CATEGORIES.filter(
    (cat) => cat === 'all' || listedIntegrations.some((i) => i.category === cat)
  );

  const connectedCount = integrations.filter((i) => i.status === ConnectionStatus.CONNECTED).length;
  const availableCount = integrations.filter((i) => i.status === 'available').length;
  // A Coming Soon entry is listed but nothing can use it yet, so the
  // "Available" total leaves it out.
  const usableCount = listedIntegrations.filter((i) => i.status !== 'coming_soon').length;

  const selectedIntegration = showConnectModal ? integrations.find((i) => i.id === showConnectModal) : null;
  const showDelegatedMcpCard =
    delegatedMcp?.enabled === true && !integrations.some((i) => i.integration_type === 'claude-mcp');

  // ``integration`` seeds the non-secret fields from what is already stored.
  // Without it, reopening the form on a live PayPal connection would show the
  // sandbox default and quietly downgrade the environment on save.
  const resetFormState = (integration?: IntegrationConfig) => {
    const stored = integration?.config ?? {};
    setWebhookUrl('');
    // Seeded from what is stored: a blank zone would fail its pattern on save.
    setZoneId(typeof stored['zone_id'] === 'string' ? stored['zone_id'] : '');
    setWeatherBanner(stored['notify_banner'] !== false);
    setWeatherBell(stored['notify_bell'] !== false);
    setWeatherEmail(stored['notify_email'] === true);
    setStateCode('');
    setFdid('');
    setAgencyId('');
    setGenericWebhookUrl('');
    setGenericWebhookSecret('');
    setWebhookEventTypes(
      Array.isArray(stored['event_types'])
        ? stored['event_types'].filter((e): e is string => WEBHOOK_EVENT_OPTIONS.some((option) => option.value === e))
        : []
    );
    setWebhookEventTypesChanged(false);
    setWebhookSendsNothing(sendsNoWebhookEvent(stored['event_types']));
    setImportFormat('csv');
    // Seeded from what is stored, so a save from Settings or a reconnection
    // does not put the sync direction, matching or auto-sync back to defaults.
    setSfInstanceUrl(typeof stored['instance_url'] === 'string' ? stored['instance_url'] : '');
    setSfClientId('');
    setSfClientSecret('');
    setSfRefreshToken('');
    setSfWebhookSecret('');
    setSfEnvironment(stored['environment'] === 'sandbox' ? 'sandbox' : 'production');
    setSfSyncDirection(typeof stored['sync_direction'] === 'string' ? stored['sync_direction'] : 'push');
    setSfMatchStrategy(typeof stored['match_strategy'] === 'string' ? stored['match_strategy'] : 'email');
    setSfGracefulFields(stored['graceful_fields'] !== false);
    setSfAutoSync(stored['auto_sync_enabled'] === true);
    setDocumensoBaseUrl(typeof stored['api_base_url'] === 'string' ? stored['api_base_url'] : '');
    setDocumensoApiToken('');
    setDocumensoWebhookSecret('');
    setCalcomBaseUrl(typeof stored['api_base_url'] === 'string' ? stored['api_base_url'] : '');
    setCalcomApiKey('');
    setCalcomWebhookSecret('');
    setPaypalEnvironment(typeof stored['environment'] === 'string' ? stored['environment'] : 'sandbox');
    setPaypalClientId('');
    setPaypalClientSecret('');
    setPaypalWebhookId(typeof stored['webhook_id'] === 'string' ? stored['webhook_id'] : '');
    setPaypalAutoApply(stored['auto_apply_payments'] !== false);
    setPaypalMeUrl(typeof stored['paypal_me_url'] === 'string' ? stored['paypal_me_url'] : '');
    setPaypalAccountEmail(typeof stored['account_email'] === 'string' ? stored['account_email'] : '');
    setMysqlForm(mysqlFormFrom(stored));
    setZeffyApiKey('');
    setZeffyWebhookSecret('');
    // Every switch on this add-on defaults to off; reopening the form on a
    // live connection must show what is stored, not the defaults.
    setMcpAccessMode(stored['access_mode'] === 'read_write' ? 'read_write' : 'read_only');
    setMcpExposeFinance(stored['expose_finance'] === true);
    setMcpExposeMedical(stored['expose_medical_screening'] === true);
    setMcpExposeFullSchedule(stored['expose_full_schedule'] === true);
    setMcpExposeMedicalSupplies(stored['expose_medical_supplies'] === true);
    setMcpOauthEnabled(stored['oauth_enabled'] === true);
    setIcalEventTypes(
      Array.isArray(stored['included_event_types'])
        ? stored['included_event_types'].filter((t): t is string => typeof t === 'string')
        : []
    );
    setIcalIncludeShifts(stored['include_shifts'] === true);
    setIcalOutreachDetails(stored['include_outreach_details'] === true);
    // The key is never echoed back; a blank one on save means "keep it".
    setGwsServiceAccountKey('');
    setGwsKeyFileName('');
    setGwsAdminEmail(typeof stored['admin_email'] === 'string' ? stored['admin_email'] : '');
    setGwsDomain(typeof stored['domain'] === 'string' ? stored['domain'] : '');
    setGwsOrgUnitPath(typeof stored['org_unit_path'] === 'string' ? stored['org_unit_path'] : '/');
    setGwsGroups(
      Array.isArray(stored['group_emails'])
        ? stored['group_emails'].filter((g): g is string => typeof g === 'string').join('\n')
        : ''
    );
    setGwsSheetsFolder(typeof stored['sheets_folder_id'] === 'string' ? stored['sheets_folder_id'] : '');
    // The client secret is never echoed back either.
    setMsTenantId(typeof stored['tenant_id'] === 'string' ? stored['tenant_id'] : '');
    setMsClientId(typeof stored['client_id'] === 'string' ? stored['client_id'] : '');
    setMsClientSecret('');
    setMsDomain(typeof stored['domain'] === 'string' ? stored['domain'] : '');
    setMsUsageLocation(typeof stored['usage_location'] === 'string' ? stored['usage_location'] : 'US');
    setMsLicenseSkuId(typeof stored['license_sku_id'] === 'string' ? stored['license_sku_id'] : '');
    setMsSecretExpiresOn(
      typeof stored['client_secret_expires_on'] === 'string' ? stored['client_secret_expires_on'] : ''
    );
    setSuspendOnRetirement(stored['suspend_on_retirement'] === true);
    setMsGroups(
      Array.isArray(stored['groups'])
        ? stored['groups'].filter((g): g is string => typeof g === 'string').join('\n')
        : ''
    );
    setEditingSettings(false);
  };

  const getConfigFromForm = (integrationType: string): Record<string, unknown> => {
    if (WEBHOOK_TYPES.has(integrationType)) {
      return { webhook_url: webhookUrl };
    }
    switch (integrationType) {
      case 'nws-weather':
        return {
          zone_id: zoneId,
          notify_banner: weatherBanner,
          notify_bell: weatherBell,
          notify_email: weatherEmail,
        };
      case 'nfirs-export':
        return { state_code: stateCode, state_fdid: fdid };
      case 'nemsis-export':
        return { state_code: stateCode, agency_id: agencyId };
      case 'generic-webhook':
        return {
          url: genericWebhookUrl,
          secret: genericWebhookSecret,
          ...(webhookEventTypesChanged ? { event_types: webhookEventTypes } : {}),
        };
      case 'epcr-import':
        return { import_format: importFormat };
      case 'ical':
        // Both sent on every save: an empty list is "every event type", and
        // omitting it would keep the previous selection.
        return {
          included_event_types: icalEventTypes,
          include_shifts: icalIncludeShifts,
          include_outreach_details: icalOutreachDetails,
        };
      case 'documenso':
        return {
          api_base_url: documensoBaseUrl.trim() || undefined,
          api_token: documensoApiToken.trim() || undefined,
          webhook_secret: documensoWebhookSecret.trim() || undefined,
        };
      case 'calcom':
        return {
          api_base_url: calcomBaseUrl.trim() || undefined,
          api_key: calcomApiKey.trim() || undefined,
          webhook_secret: calcomWebhookSecret.trim() || undefined,
        };
      case 'paypal':
        return {
          environment: paypalEnvironment,
          // Blank means "leave unchanged" — the API never echoes a stored
          // secret back, so sending '' would wipe working credentials.
          client_id: paypalClientId.trim() || undefined,
          client_secret: paypalClientSecret.trim() || undefined,
          auto_apply_payments: paypalAutoApply,
          // Public, and sent as typed: a blank box clears it, unlike the
          // credentials, which are never echoed back.
          webhook_id: paypalWebhookId.trim(),
          paypal_me_url: paypalMeUrl.trim(),
          account_email: paypalAccountEmail.trim(),
        };
      case 'zeffy':
        return {
          // Blank means "leave unchanged": neither is ever echoed back.
          api_key: zeffyApiKey.trim() || undefined,
          webhook_secret: zeffyWebhookSecret.trim() || undefined,
        };
      case MYSQL_DATABASE_TYPE:
        return mysqlConfigFromForm(mysqlForm);
      case 'google-workspace':
        return {
          service_account_key: gwsServiceAccountKey || undefined,
          admin_email: gwsAdminEmail.trim(),
          domain: gwsDomain.trim(),
          org_unit_path: gwsOrgUnitPath.trim() || '/',
          group_emails: gwsGroups
            .split(/[\s,]+/)
            .map((g) => g.trim())
            .filter(Boolean),
          suspend_on_retirement: suspendOnRetirement,
          // null, not omitted, when emptied: that must clear a stored folder.
          // A value the server would refuse is left out instead, so the stored
          // folder is kept and the rest of the settings still save; the field
          // stays flagged until it is fixed (single-save rule, KNOWN_LIMITATIONS
          // "Forms — Save With an Error").
          ...(gwsSheetsFolderError ? {} : { sheets_folder_id: driveFolderId(gwsSheetsFolder) }),
        };
      case 'microsoft-365':
        return {
          tenant_id: msTenantId.trim(),
          // Stored encrypted and never shown, so blank on a settings save
          // means "keep the saved one"; connecting still requires it.
          client_id: msClientId.trim() || undefined,
          // Blank means "keep the stored secret" on a settings save.
          client_secret: msClientSecret.trim() || undefined,
          domain: msDomain.trim(),
          usage_location: msUsageLocation.trim().toUpperCase() || 'US',
          // Sent even when blank: clearing it switches to group-based licensing.
          license_sku_id: msLicenseSkuId.trim(),
          // Sent even when blank, so clearing the date stops the warnings.
          client_secret_expires_on: msSecretExpiresOn,
          groups: msGroups
            .split(/[\s,]+/)
            .map((g) => g.trim())
            .filter(Boolean),
          suspend_on_retirement: suspendOnRetirement,
        };
      case 'claude-mcp':
        return {
          access_mode: mcpAccessMode,
          expose_finance: mcpExposeFinance,
          expose_medical_screening: mcpExposeMedical,
          expose_full_schedule: mcpExposeFullSchedule,
          expose_medical_supplies: mcpExposeMedicalSupplies,
          oauth_enabled: mcpOauthEnabled,
        };
      case 'salesforce':
        return {
          // Settings cannot move the integration to another org (owner
          // decision, 2026-11-16): a stored refresh token belongs to one org,
          // and Salesforce's token reply would put the old instance URL back
          // at the next sync. So Settings leaves both out of the save.
          instance_url: editingSettings ? undefined : sfInstanceUrl,
          environment: editingSettings ? undefined : sfEnvironment,
          client_id: sfClientId || undefined,
          client_secret: sfClientSecret || undefined,
          refresh_token: sfRefreshToken || undefined,
          webhook_secret: sfWebhookSecret.trim() || undefined,
          sync_direction: sfSyncDirection,
          match_strategy: sfMatchStrategy,
          graceful_fields: sfGracefulFields,
          auto_sync_enabled: sfAutoSync,
        };
      default:
        return {};
    }
  };

  const handleConnect = async (integrationId: string) => {
    const integration = integrations.find((i) => i.id === integrationId);
    if (!integration) return;

    setSaving(integrationId, true);
    try {
      const config = getConfigFromForm(integration.integration_type);
      const updated = await integrationsService.connectIntegration(integrationId, config);
      setIntegrations((prev) => prev.map((i) => (i.id === integrationId ? updated : i)));
      if (openModalRef.current === integrationId) {
        setShowConnectModal(null);
        resetFormState();
      }
      toast.success(
        isActivation(integration.integration_type) ? `${integration.name} activated` : `${integration.name} connected`
      );
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err,
          isActivation(integration.integration_type)
            ? `Failed to activate ${integration.name}`
            : 'Failed to connect integration'
        )
      );
    } finally {
      setSaving(integrationId, false);
    }
  };

  // A Client ID and Client Secret belong to one Connected App, and the stored
  // pair is never sent back. A new ID with a blank secret box would keep the
  // old secret beside it, and Salesforce rejects that pair at the next sign-in
  // or token refresh, so Settings asks for both. A secret alone stays allowed:
  // that is rotating the same app's secret.
  const salesforceCredentialsMismatched = (integrationType: string): boolean => {
    if (!editingSettings || integrationType !== 'salesforce') return false;
    if (sfClientId.trim() && !sfClientSecret.trim()) {
      toast.error('Enter the Client Secret of the new Connected App. The saved secret belongs to the current one.');
      return true;
    }
    return false;
  };

  const handleSaveSettings = async (integrationId: string) => {
    const integration = integrations.find((i) => i.id === integrationId);
    if (!integration) return;

    // A stored credential belongs to the host it was made on, and the API
    // refuses to move it to a new one, so a changed base URL needs its
    // credential in the same save. Said here in words, rather than as the
    // API's 422.
    const baseUrlCredential =
      integration.integration_type === 'calcom'
        ? { baseUrl: calcomBaseUrl, credential: calcomApiKey, noun: 'key' }
        : integration.integration_type === 'documenso'
          ? { baseUrl: documensoBaseUrl, credential: documensoApiToken, noun: 'token' }
          : null;
    if (salesforceCredentialsMismatched(integration.integration_type)) return;
    if (integration.integration_type === MYSQL_DATABASE_TYPE && mysqlNeedsPassword(mysqlForm, integration.config)) {
      toast.error('Enter the password again when you change the server address, port or username.');
      return;
    }
    if (baseUrlCredential) {
      const storedBaseUrl = integration.config?.['api_base_url'];
      const newBaseUrl = baseUrlCredential.baseUrl.trim();
      if (newBaseUrl && newBaseUrl !== storedBaseUrl && !baseUrlCredential.credential.trim()) {
        const { noun } = baseUrlCredential;
        toast.error(`Enter the API ${noun} for the new base URL. The saved ${noun} belongs to the current one.`);
        return;
      }
    }

    // The reports folder is left out of the save when it is not a folder id
    // (getConfigFromForm). The rest saves, but the dialog stays open with the
    // entry and its message, so the refusal is not lost on close.
    const folderRefused = integration.integration_type === 'google-workspace' && gwsSheetsFolderError !== null;

    setSaving(integrationId, true);
    try {
      const updated = await integrationsService.updateIntegration(
        integrationId,
        getConfigFromForm(integration.integration_type)
      );
      setIntegrations((prev) => prev.map((i) => (i.id === integrationId ? updated : i)));
      if (folderRefused) {
        setMcpConfigVersion((v) => v + 1);
        toast.error(
          `${integration.name} settings saved, but not the reports folder: it is not a Drive folder ID. Fix it and save again.`
        );
        return;
      }
      if (openModalRef.current === integrationId) {
        setShowConnectModal(null);
        resetFormState();
      }
      setMcpConfigVersion((v) => v + 1);
      toast.success(`${integration.name} settings saved`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save the settings'));
    } finally {
      setSaving(integrationId, false);
    }
  };

  // The Disconnect button is replaced by Connect, so focus fell to <body>.
  // Focus moves once the replacement has rendered: a timer fired before the
  // status update committed and found nothing to focus.
  const [pendingConnectFocus, setPendingConnectFocus] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingConnectFocus) return;
    const connect = document.querySelector<HTMLButtonElement>(
      `[data-integration-connect="${CSS.escape(pendingConnectFocus)}"]`
    );
    if (!connect) return;
    connect.focus();
    setPendingConnectFocus(null);
  }, [pendingConnectFocus, integrations]);

  const handleDisconnect = async (integrationId: string) => {
    const integration = integrations.find((i) => i.id === integrationId);
    if (mcpBusy && integration?.integration_type === 'claude-mcp') return;
    const activation = integration ? isActivation(integration.integration_type) : false;
    const name = integration?.name ?? 'this integration';
    // W73: this acted on one tap. For Claude (MCP) it revokes every service key
    // and ends every member's connection, and reconnecting restores neither.
    const isMcp = integration?.integration_type === 'claude-mcp';
    // Disconnecting iCal deletes the feed token, so the published link is gone
    // for good and connecting again issues a different one.
    const isIcal = integration?.integration_type === 'ical';
    const disconnectMessage = isMcp
      ? 'Every service key is revoked and every member who connected with their own account is signed out. Reconnecting does not bring them back: keys must be issued again and members must reconnect.'
      : isIcal
        ? 'The department feed link stops working at once, and every calendar subscribed to it stops updating. Reconnecting does not bring the link back: it issues a new one, which has to be shared with members again.'
        : `${name} stops working for the department until it is ${activation ? 'activated' : 'connected'} again. Its saved settings are kept.`;
    const confirmed = await confirm({
      title: `${activation ? 'Deactivate' : 'Disconnect'} ${name}?`,
      message: disconnectMessage,
      confirmLabel: activation ? 'Deactivate' : 'Disconnect',
      cancelLabel: activation ? 'Keep it active' : 'Keep it connected',
      variant: isMcp || isIcal ? 'danger' : 'warning',
    });
    if (!confirmed) return;
    try {
      await integrationsService.disconnectIntegration(integrationId);
      setIntegrations((prev) =>
        prev.map((i) => (i.id === integrationId ? { ...i, status: 'available' as const, enabled: false } : i))
      );
      toast.success(`${integration?.name ?? 'Integration'} ${activation ? 'deactivated' : 'disconnected'}`);
      setPendingConnectFocus(integrationId);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, activation ? 'Failed to deactivate integration' : 'Failed to disconnect integration')
      );
    }
  };

  // The backend treats an explicit "" refresh_token on a Salesforce update as
  // "switch to the client-credentials flow" and discards the stored refresh
  // and access tokens. The config form cannot send it — a blank field is
  // omitted, which means "leave unchanged" for every secret on this page — so
  // the switch is its own control and touches nothing else (INT-11).
  const handleSwitchSalesforceToClientCredentials = async () => {
    const salesforce = integrations.find(
      (i) => i.integration_type === 'salesforce' && i.status === ConnectionStatus.CONNECTED
    );
    if (!salesforce) return;
    const confirmed = await confirm({
      title: 'Switch Salesforce to client credentials?',
      message:
        "Salesforce will stop signing in as the person who connected it. The saved refresh token is discarded and the next sync signs in with your Connected App's own client ID and secret, using Salesforce's client-credentials flow. That flow must be enabled on the Connected App, with a Run As user, or syncs will fail until it is.",
      confirmLabel: 'Switch to client credentials',
      cancelLabel: 'Keep the current connection',
      variant: 'warning',
    });
    if (!confirmed) return;
    setSwitchingSfAuth(true);
    try {
      await integrationsService.updateIntegration(salesforce.id, { refresh_token: '' });
      setReadiness(null);
      setPreview(null);
      toast.success('Salesforce now uses client credentials');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not switch Salesforce to client credentials'));
    } finally {
      setSwitchingSfAuth(false);
    }
  };

  const handleTestConnection = async (integrationId: string) => {
    if (testingIds.has(integrationId)) return;
    setTestingIds((prev) => new Set(prev).add(integrationId));
    try {
      const result = await integrationsService.testConnection(integrationId);
      if (result.success) {
        toast.success(result.message);
      } else {
        toast.error(result.message);
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Connection test failed'));
    } finally {
      setTestingIds((prev) => {
        const next = new Set(prev);
        next.delete(integrationId);
        return next;
      });
      // The test is recorded as a run, so the card's health and last error
      // have moved; the response carries only the message.
      void loadIntegrations();
    }
  };

  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [googleAttention, setGoogleAttention] = useState<GoogleWorkspaceAttentionItem[]>([]);
  const [showGoogleAttention, setShowGoogleAttention] = useState(false);
  // At most one directory is connected; its name words the list and the link.
  const connectedDirectory = integrations.find(
    (i) => isDirectory(i.integration_type) && i.status === ConnectionStatus.CONNECTED
  );
  const googleWorkspaceConnected = connectedDirectory !== undefined;
  const directoryName = connectedDirectory?.name ?? 'Google Workspace';
  const directoryVendor = DIRECTORY_VENDORS[connectedDirectory?.integration_type ?? ''] ?? 'Google';

  useEffect(() => {
    if (!canManage || !googleWorkspaceConnected) {
      setGoogleAttention([]);
      return;
    }
    let cancelled = false;
    integrationsService
      .getGoogleWorkspaceAttention()
      .then((items) => {
        if (!cancelled) setGoogleAttention(items);
      })
      .catch((err: unknown) => {
        if (!cancelled) toast.error(getErrorMessage(err, `Could not load ${directoryName} accounts needing attention`));
      });
    return () => {
      cancelled = true;
    };
  }, [canManage, googleWorkspaceConnected, directoryName]);

  const handleLinkExistingGoogle = async () => {
    setLinkingGoogle(true);
    try {
      const preview = await integrationsService.linkExistingGoogleMembers();
      if (preview.linked === 0) {
        toast.success(`No members to link. ${describeGoogleLinkSkips(preview)}`);
        return;
      }
      const confirmed = await confirm({
        title: `Link ${preview.linked} existing ${preview.linked === 1 ? 'member' : 'members'} to ${directoryVendor}?`,
        message: `Each one's Logbook email is already an account in ${directoryName}. Once linked, The Logbook suspends that account when the member leaves and lifts its own suspension if they return; it changes nothing else about the account. ${describeGoogleLinkSkips(preview)}`,
        confirmLabel: 'Link accounts',
        cancelLabel: 'Not now',
        variant: 'warning',
      });
      if (!confirmed) return;
      const result = await integrationsService.linkExistingGoogleMembers(preview.linked);
      toast.success(`Linked ${result.linked} ${result.linked === 1 ? 'member' : 'members'} to ${directoryName}`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, `Could not link existing members to ${directoryName}`));
    } finally {
      setLinkingGoogle(false);
    }
  };

  const handleToggleBookings = async () => {
    const next = !showBookingsPanel;
    setShowBookingsPanel(next);
    if (next && calcomBookings === null) {
      setLoadingBookings(true);
      setBookingsFailed(false);
      try {
        setCalcomBookings(await integrationsService.getCalcomBookings());
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to load Cal.com bookings'));
        // Left null so the next open asks again; an empty list read "No
        // upcoming bookings" and was cached until a reload.
        setBookingsFailed(true);
      } finally {
        setLoadingBookings(false);
      }
    }
  };

  const handleSalesforceSync = async (syncType: 'members' | 'training' | 'events' | 'pull-contacts') => {
    setSyncing(syncType);
    try {
      if (syncType === 'members') {
        const result = await integrationsService.salesforcePushMembers();
        toast.success(result.message);
      } else if (syncType === 'training') {
        const result = await integrationsService.salesforcePushTraining();
        toast.success(result.message);
      } else if (syncType === 'events') {
        const result = await integrationsService.salesforcePushEvents();
        toast.success(result.message);
      } else if (syncType === 'pull-contacts') {
        const result = await integrationsService.salesforcePullContacts();
        const pulled = `Pulled ${result.count} contact${result.count === 1 ? '' : 's'}`;
        if (result.count === 0) {
          toast.success('No contacts have changed in Salesforce since the last pull.');
        } else if (!result.inbound_enabled) {
          toast.success(
            `${pulled} but applied nothing. Set sync direction to Pull or Bidirectional to update members.`
          );
        } else {
          const counts = [
            `${result.updated} member${result.updated === 1 ? '' : 's'} updated`,
            `${result.unmatched} unmatched`,
            ...(result.failed > 0 ? [`${result.failed} could not be applied`] : []),
          ];
          toast.success(`${pulled}: ${counts.join(', ')}.`);
        }
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Sync failed'));
    } finally {
      setSyncing(null);
    }
  };

  const handleSalesforceOAuth = async (integrationId: string) => {
    if (!sfInstanceUrl.trim()) {
      toast.error('Enter your Salesforce instance URL before connecting');
      return;
    }
    if (salesforceCredentialsMismatched('salesforce')) return;
    setSaving(integrationId, true);
    try {
      // Persist the entered config (instance URL, environment, match strategy,
      // and any Connected App credentials) so the connect endpoint can read
      // them, then hand off to Salesforce's consent screen. The OAuth callback
      // marks the integration connected and stores the refresh token.
      await integrationsService.updateIntegration(integrationId, getConfigFromForm('salesforce'));
      window.location.href = await integrationsService.startSalesforceConnect();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to start Salesforce connection'));
      setSaving(integrationId, false);
    }
  };

  const handleCheckReadiness = async () => {
    setCheckingReadiness(true);
    try {
      const result = await integrationsService.salesforceReadiness();
      setReadiness(result);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Readiness check failed'));
    } finally {
      setCheckingReadiness(false);
    }
  };

  const handlePreviewMembers = async () => {
    setPreviewing(true);
    try {
      const result = await integrationsService.salesforcePreviewMembers();
      setPreview(result);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Preview failed'));
    } finally {
      setPreviewing(false);
    }
  };

  const renderConfigForm = (integration: IntegrationConfig) => {
    const itype = integration.integration_type;

    if (WEBHOOK_TYPES.has(itype)) {
      return (
        <div className="space-y-3">
          <div>
            <label htmlFor="messaging-webhook-url" className={labelClass}>
              Webhook URL
            </label>
            <input
              autoComplete="off"
              id="messaging-webhook-url"
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={
                itype === 'discord'
                  ? 'https://discord.com/api/webhooks/...'
                  : itype === 'microsoft-teams'
                    ? 'https://yourorg.webhook.office.com/...'
                    : 'https://hooks.slack.com/services/...'
              }
              className={inputClass}
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              {itype === 'slack' && 'Create an incoming webhook in your Slack workspace settings.'}
              {itype === 'discord' && 'Create a webhook in your Discord channel settings.'}
              {itype === 'microsoft-teams' &&
                'Create an incoming webhook, or a Workflows flow that posts webhook requests, in your Teams channel.'}
              {editingSettings && ' Leave it blank to keep the saved address.'}
            </p>
          </div>
        </div>
      );
    }

    switch (itype) {
      case 'nws-weather':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="nws-zone-id" className={labelClass}>
                NWS Zone ID
              </label>
              <input
                id="nws-zone-id"
                type="text"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value.toUpperCase())}
                placeholder="NYZ072"
                pattern="[A-Z]{2}[CZ]\d{3}"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Find your zone at weather.gov. Format: state code + C/Z + 3 digits (e.g., NYZ072, CAC006).
              </p>
            </div>
            <fieldset>
              <legend className={labelClass}>Tell members about severe weather</legend>
              <p className="text-theme-text-muted text-xs">
                The zone is checked every 15 minutes. Only Severe and Extreme alerts count, such as tornado, severe
                thunderstorm and flash flood warnings.
              </p>
              <div className="mt-2 space-y-1">
                {[
                  {
                    label: 'Dashboard banner while the alert is active',
                    checked: weatherBanner,
                    set: setWeatherBanner,
                  },
                  { label: 'Bell notice when an alert is issued', checked: weatherBell, set: setWeatherBell },
                  {
                    label: 'Email when an alert is issued (members can turn these emails off)',
                    checked: weatherEmail,
                    set: setWeatherEmail,
                  },
                ].map((option) => (
                  <label key={option.label} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={option.checked}
                      onChange={(e) => option.set(e.target.checked)}
                    />
                    <span className="text-theme-text-primary">{option.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        );

      case 'nfirs-export':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="nfirs-state-code" className={labelClass}>
                State Code
              </label>
              <input
                spellCheck={false}
                id="nfirs-state-code"
                type="text"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                placeholder="NY"
                maxLength={2}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="nfirs-fdid" className={labelClass}>
                Fire Department ID (FDID)
              </label>
              <input
                id="nfirs-fdid"
                type="text"
                value={fdid}
                onChange={(e) => setFdid(e.target.value)}
                placeholder="12345"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">Your state-assigned FDID for NFIRS reporting.</p>
            </div>
          </div>
        );

      case 'nemsis-export':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="nemsis-state-code" className={labelClass}>
                State Code
              </label>
              <input
                spellCheck={false}
                id="nemsis-state-code"
                type="text"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                placeholder="NY"
                maxLength={2}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="nemsis-agency-id" className={labelClass}>
                State-Assigned Agency ID
              </label>
              <input
                id="nemsis-agency-id"
                type="text"
                value={agencyId}
                onChange={(e) => setAgencyId(e.target.value)}
                placeholder="A12345"
                className={inputClass}
              />
            </div>
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Exports dispatch/response data only (timestamps, disposition, crew). Clinical data (vitals, medications,
                procedures) requires your ePCR vendor.
              </p>
            </div>
          </div>
        );

      case 'generic-webhook':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="webhook-url" className={labelClass}>
                Webhook URL
              </label>
              <input
                autoComplete="off"
                id="webhook-url"
                type="url"
                value={genericWebhookUrl}
                onChange={(e) => setGenericWebhookUrl(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the saved address' : 'https://example.com/webhook'}
                aria-describedby="webhook-url-hint"
                className={inputClass}
              />
              <p id="webhook-url-hint" className="text-theme-text-muted mt-1 text-xs">
                Stored encrypted and never shown again.
                {editingSettings
                  ? ' Leave it blank to keep the saved address.'
                  : ' When connecting again after a disconnect, leave it blank to keep the saved address.'}
              </p>
            </div>
            <div>
              <label htmlFor="webhook-secret" className={labelClass}>
                Secret (optional)
              </label>
              <input
                autoComplete="new-password"
                id="webhook-secret"
                type="password"
                value={genericWebhookSecret}
                onChange={(e) => setGenericWebhookSecret(e.target.value)}
                placeholder="HMAC signing secret"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                If set, each request is signed with HMAC-SHA256 in the X-Webhook-Signature header.
                {editingSettings && ' Leave it blank to keep the saved secret, if one was entered.'}
              </p>
            </div>
            <fieldset>
              <legend className={labelClass}>Send these events</legend>
              <div className="mt-1 space-y-1">
                {WEBHOOK_EVENT_OPTIONS.map((option) => (
                  <label key={option.value} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={webhookEventTypes.includes(option.value)}
                      onChange={(e) => {
                        setWebhookEventTypesChanged(true);
                        setWebhookEventTypes((current) =>
                          e.target.checked
                            ? [...current, option.value]
                            : current.filter((value) => value !== option.value)
                        );
                      }}
                    />
                    <span className="text-theme-text-primary">{option.label}</span>
                    <code className="text-theme-text-muted text-xs">{option.value}</code>
                  </label>
                ))}
              </div>
              {webhookSendsNothing && !webhookEventTypesChanged && (
                <div className="alert-warning mt-2 text-sm">
                  <p>
                    This webhook was set to an event that is no longer sent, so it receives nothing. Tick the events it
                    should receive, or send it every event.
                  </p>
                  <button
                    type="button"
                    className="btn-secondary btn-sm mt-2"
                    onClick={() => setWebhookEventTypesChanged(true)}
                  >
                    Send every event
                  </button>
                </div>
              )}
              <p className="text-theme-text-muted mt-1 text-xs">
                Leave all unticked to send every event. Each request carries the event name in its event_type field and
                the X-Webhook-Event header.
              </p>
            </fieldset>
          </div>
        );

      case 'ical':
        return (
          <div className="space-y-3">
            <fieldset>
              <legend className={labelClass}>Event types in the feed</legend>
              <div className="mt-1 space-y-1">
                {ICAL_EVENT_TYPE_OPTIONS.map((value) => (
                  <label key={value} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={icalEventTypes.includes(value)}
                      onChange={(e) =>
                        setIcalEventTypes((current) =>
                          e.target.checked ? [...current, value] : current.filter((t) => t !== value)
                        )
                      }
                    />
                    <span className="text-theme-text-primary">{getEventTypeLabel(value)}</span>
                  </label>
                ))}
              </div>
              <p className="text-theme-text-muted mt-1 text-xs">
                Leave all unticked to publish every type. Drafts and cancelled events are never published.
              </p>
            </fieldset>
            <label className="text-theme-text-primary flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={icalIncludeShifts}
                onChange={(e) => setIcalIncludeShifts(e.target.checked)}
                className="form-checkbox mt-0.5"
              />
              <span>
                Include duty shifts
                <span className="text-theme-text-muted block text-xs">
                  Adds each scheduled shift&apos;s times and platoon. Who is assigned and shift notes are never
                  published.
                </span>
              </span>
            </label>
            <label className="text-theme-text-primary flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={icalOutreachDetails}
                onChange={(e) => setIcalOutreachDetails(e.target.checked)}
                className="form-checkbox mt-0.5"
              />
              <span>
                Show who asked for an outreach event, and where it is
                <span className="text-theme-text-muted block text-xs">
                  Off, an event made from an outreach request reads &ldquo;Community outreach event&rdquo; with no
                  location, as on your public calendar. On, anyone with the link sees the requester&apos;s name and the
                  address they gave.
                </span>
              </span>
            </label>
          </div>
        );

      case 'epcr-import':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="epcr-import-format" className={labelClass}>
                Import Format
              </label>
              <select
                id="epcr-import-format"
                value={importFormat}
                onChange={(e) => setImportFormat(e.target.value)}
                className={inputClass}
              >
                <option value="csv">CSV (any vendor)</option>
                <option value="nemsis_xml">NEMSIS 3.5 XML</option>
              </select>
              <p className="text-theme-text-muted mt-1 text-xs">
                Works with file exports from ImageTrend, ESO, Zoll, or any ePCR vendor. Upload files after connecting.
              </p>
            </div>
            {integration.contains_phi && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                <div className="flex items-start space-x-2">
                  <Shield className="mt-0.5 h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" />
                  <p className="text-xs text-rose-700 dark:text-rose-400">
                    This integration handles protected health information (PHI). Uploaded files are processed and
                    deleted — only dispatch/response data is stored.
                  </p>
                </div>
              </div>
            )}
          </div>
        );

      case 'salesforce':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="sf-instance-url" className={labelClass}>
                Salesforce Instance URL
              </label>
              <input
                autoComplete="off"
                id="sf-instance-url"
                type="url"
                value={sfInstanceUrl}
                onChange={(e) => setSfInstanceUrl(e.target.value.trim())}
                placeholder="https://yourorg.my.salesforce.com"
                className={editingSettings ? `${inputClass} ${lockedFieldClass}` : inputClass}
                readOnly={editingSettings}
                aria-describedby="sf-instance-url-help"
              />
              <p id="sf-instance-url-help" className="text-theme-text-muted mt-1 text-xs">
                {editingSettings
                  ? 'The org this integration is connected to. To move to another Salesforce org, disconnect and connect again.'
                  : 'Your Salesforce org URL (e.g., https://yourorg.my.salesforce.com).'}
              </p>
            </div>
            <div>
              <label htmlFor="sf-environment" className={labelClass}>
                Environment
              </label>
              <select
                id="sf-environment"
                value={sfEnvironment}
                onChange={(e) => setSfEnvironment(e.target.value)}
                className={editingSettings ? `${inputClass} ${lockedFieldClass}` : inputClass}
                disabled={editingSettings}
                aria-describedby="sf-environment-help"
              >
                <option value="production">Production</option>
                <option value="sandbox">Sandbox</option>
              </select>
              <p id="sf-environment-help" className="text-theme-text-muted mt-1 text-xs">
                {editingSettings
                  ? 'Fixed for this connection, like the instance URL.'
                  : 'Select Sandbox if connecting to a Salesforce sandbox org for testing.'}
              </p>
            </div>
            <div>
              <label htmlFor="sf-match-strategy" className={labelClass}>
                Contact Matching
              </label>
              <select
                id="sf-match-strategy"
                value={sfMatchStrategy}
                onChange={(e) => setSfMatchStrategy(e.target.value)}
                className={inputClass}
              >
                <option value="email">Match by email (recommended)</option>
                <option value="email_lastname">Match by email + last name (stricter)</option>
                <option value="external_id">Never match &mdash; always create new</option>
              </select>
              <p className="text-theme-text-muted mt-1 text-xs">
                How to reconcile members with Contacts your org may already have. Matching avoids creating duplicate
                Contacts.
              </p>
            </div>

            {/* Recommended path: one-click OAuth */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  void handleSalesforceOAuth(integration.id);
                }}
                disabled={connecting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-800 px-4 py-2.5 text-sm text-white transition-colors hover:bg-red-900 disabled:opacity-50"
              >
                <ExternalLink className="h-4 w-4" />
                <span>
                  {connecting
                    ? 'Redirecting…'
                    : editingSettings
                      ? 'Re-authorize with Salesforce'
                      : 'Connect with Salesforce'}
                </span>
              </button>
              <p className="text-theme-text-muted mt-1 text-xs">
                {editingSettings ? (
                  <>
                    Saves these settings, then signs in to Salesforce again and replaces the stored token. Use it if the
                    token was revoked or has expired. Sign in to the same org.
                  </>
                ) : (
                  <>
                    Recommended. Redirects you to Salesforce to grant access &mdash; no refresh token to copy. Uses your
                    department&apos;s Connected App if configured below, otherwise the platform&apos;s.
                  </>
                )}
              </p>
            </div>

            {/* Divider */}
            <div className="flex items-center gap-3 py-1">
              <div className="bg-theme-surface-border h-px flex-1" />
              <span className="text-theme-text-muted text-xs uppercase">
                {editingSettings ? 'or replace credentials manually' : 'or connect manually'}
              </span>
              <div className="bg-theme-surface-border h-px flex-1" />
            </div>

            <div>
              <label htmlFor="sf-client-id" className={labelClass}>
                Connected App Client ID
              </label>
              <input
                id="sf-client-id"
                type="text"
                value={sfClientId}
                onChange={(e) => setSfClientId(e.target.value)}
                placeholder={
                  editingSettings
                    ? 'Leave blank to keep the saved ID, if any'
                    : '3MVG9… (optional if using the platform app)'
                }
                className={inputClass}
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="sf-client-secret" className={labelClass}>
                Client Secret
              </label>
              <input
                id="sf-client-secret"
                type="password"
                value={sfClientSecret}
                onChange={(e) => setSfClientSecret(e.target.value)}
                placeholder={
                  editingSettings ? 'Leave blank to keep the saved secret, if any' : 'Connected App client secret'
                }
                className={inputClass}
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="sf-refresh-token" className={labelClass}>
                Refresh Token
              </label>
              <input
                id="sf-refresh-token"
                type="password"
                value={sfRefreshToken}
                onChange={(e) => setSfRefreshToken(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the current token' : 'OAuth refresh token'}
                className={inputClass}
                autoComplete="off"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                {editingSettings
                  ? 'Paste a token only to replace the stored one, or use “Re-authorize with Salesforce” above.'
                  : 'Only for a manual connection: paste the token, then click Connect below. Leave blank if you use “Connect with Salesforce” above.'}
              </p>
            </div>
            <div>
              <label htmlFor="sf-webhook-secret" className={labelClass}>
                Webhook Secret (optional)
              </label>
              <input
                id="sf-webhook-secret"
                type="password"
                value={sfWebhookSecret}
                onChange={(e) => setSfWebhookSecret(e.target.value)}
                placeholder="Signing secret for changes sent from Salesforce"
                className={inputClass}
                autoComplete="off"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Set a secret to accept contact changes as they happen in Salesforce.
                {editingSettings && ' Leave it blank to keep the saved secret, if one was entered.'} They apply only
                when sync direction is Pull or Bidirectional. Have Salesforce send them, signed with the same secret,
                to:
              </p>
              <code className="bg-theme-surface-secondary text-theme-text-secondary mt-1 block rounded px-2 py-1 text-xs break-all">
                {webhookCallbackUrl('salesforce', integration.id)}
              </code>
            </div>
            <div>
              <label htmlFor="sf-sync-direction" className={labelClass}>
                Sync Direction
              </label>
              <select
                id="sf-sync-direction"
                value={sfSyncDirection}
                onChange={(e) => setSfSyncDirection(e.target.value)}
                className={inputClass}
              >
                <option value="push">Push (Logbook &rarr; Salesforce)</option>
                <option value="pull">Pull (Salesforce &rarr; Logbook)</option>
                <option value="both">Bidirectional</option>
              </select>
            </div>
            <div className="flex items-start gap-2">
              <input
                id="sf-graceful-fields"
                type="checkbox"
                checked={sfGracefulFields}
                onChange={(e) => setSfGracefulFields(e.target.checked)}
                className="mt-0.5"
              />
              <label htmlFor="sf-graceful-fields" className="text-theme-text-secondary text-xs">
                Skip custom fields my Salesforce org hasn&apos;t created yet (recommended while building out your org).
              </label>
            </div>
            <div className="flex items-start gap-2">
              <input
                id="sf-auto-sync"
                type="checkbox"
                checked={sfAutoSync}
                onChange={(e) => setSfAutoSync(e.target.checked)}
                className="mt-0.5"
              />
              <label htmlFor="sf-auto-sync" className="text-theme-text-secondary text-xs">
                Sync automatically every 30 minutes in the direction set above. The manual sync buttons still work.
              </label>
            </div>
            <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3">
              <p className="text-xs text-blue-700 dark:text-blue-400">
                Create a Connected App in Salesforce Setup &rarr; App Manager with the &ldquo;api&rdquo; and
                &ldquo;refresh_token&rdquo; OAuth scopes, and add this app&apos;s callback URL to it.
              </p>
            </div>
          </div>
        );

      case 'google-workspace':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="gws-key" className={labelClass}>
                Service account key (JSON)
              </label>
              <input
                id="gws-key"
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file
                    .text()
                    .then((text) => {
                      setGwsServiceAccountKey(text);
                      setGwsKeyFileName(file.name);
                    })
                    .catch(() => toast.error('The key file could not be read'));
                }}
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs wrap-break-word">
                {gwsKeyFileName
                  ? `Loaded ${gwsKeyFileName}. It is stored encrypted and never shown again.`
                  : editingSettings
                    ? 'A key is stored. Choose a file only to replace it.'
                    : 'Create a service account in Google Cloud, enable the Admin SDK API, and download a JSON key.'}
              </p>
            </div>
            <div>
              <label htmlFor="gws-admin" className={labelClass}>
                Admin to act as
              </label>
              <input
                autoComplete="off"
                spellCheck={false}
                id="gws-admin"
                type="email"
                value={gwsAdminEmail}
                onChange={(e) => setGwsAdminEmail(e.target.value)}
                placeholder="admin@firedept.org"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                A Workspace admin allowed to create users and manage groups.
              </p>
            </div>
            <div>
              <label htmlFor="gws-domain" className={labelClass}>
                Domain
              </label>
              <input
                id="gws-domain"
                type="text"
                value={gwsDomain}
                onChange={(e) => setGwsDomain(e.target.value)}
                placeholder="firedept.org"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Must match the department email domain in Organization Settings. Accounts are created at those
                addresses.
              </p>
            </div>
            <div>
              <label htmlFor="gws-ou" className={labelClass}>
                Organizational unit
              </label>
              <input
                id="gws-ou"
                type="text"
                value={gwsOrgUnitPath}
                onChange={(e) => setGwsOrgUnitPath(e.target.value)}
                placeholder="/Members"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="gws-groups" className={labelClass}>
                Add new members to these groups (optional)
              </label>
              <textarea
                id="gws-groups"
                rows={3}
                value={gwsGroups}
                onChange={(e) => setGwsGroups(e.target.value)}
                placeholder={'members@firedept.org\nannouncements@firedept.org'}
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">One address per line, up to 20.</p>
            </div>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={suspendOnRetirement}
                onChange={(e) => setSuspendOnRetirement(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Suspend the account when a member retires</span>
                <span className="text-theme-text-muted block text-xs">
                  Off by default: a Life member marked Retired keeps their account. When on, the Retired mark suspends
                  the account as a drop does, and removing the mark lifts it. It applies to members marked while it is
                  on; members already marked are not changed when you turn it on or off. A member recorded as deceased
                  always has the account suspended.
                </span>
              </span>
            </label>
            <FormField
              id="gws-sheets-folder"
              label="Reports folder for Google Sheets"
              optional
              labelClassName={labelClass}
              error={gwsSheetsFolderError}
              hint={
                <>
                  Set this to add a Google Sheets button to the Reports page. Use a folder in a Shared Drive, and add
                  the service account&apos;s email (from its key file) to that drive as a Contributor. The account signs
                  in as itself to do this, so no domain-wide delegation is needed. Anyone with access to the drive can
                  read the reports sent there. Leave blank to turn it off.
                </>
              }
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={gwsSheetsFolder}
                  onChange={(e) => setGwsSheetsFolder(e.target.value)}
                  placeholder="Folder ID or drive.google.com/drive/folders/… address"
                  className={inputClass}
                />
              )}
            </FormField>
            <p className="text-theme-text-muted text-xs">
              In the Google Admin console, open Security &rarr; API controls &rarr; Domain-wide delegation and authorize
              the service account&apos;s client ID for <code>https://www.googleapis.com/auth/admin.directory.user</code>{' '}
              and <code>https://www.googleapis.com/auth/admin.directory.group.member</code>. Also authorize the
              read-only <code>https://www.googleapis.com/auth/admin.directory.orgunit.readonly</code> so{' '}
              <strong>Test</strong> can confirm the organizational unit exists; only Test uses it. Each account created
              uses a Workspace license.
            </p>
          </div>
        );

      case 'microsoft-365':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="ms-tenant" className={labelClass}>
                Directory (tenant) ID
              </label>
              <input
                id="ms-tenant"
                type="text"
                value={msTenantId}
                onChange={(e) => setMsTenantId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ms-client" className={labelClass}>
                Application (client) ID
              </label>
              <input
                id="ms-client"
                type="text"
                value={msClientId}
                onChange={(e) => setMsClientId(e.target.value)}
                placeholder={
                  editingSettings ? 'Leave blank to keep the saved ID' : '00000000-0000-0000-0000-000000000000'
                }
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ms-secret" className={labelClass}>
                Client secret value
              </label>
              <input
                id="ms-secret"
                type="password"
                autoComplete="off"
                value={msClientSecret}
                onChange={(e) => setMsClientSecret(e.target.value)}
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                {editingSettings
                  ? 'A secret is stored. Enter one only to replace it, for example before it expires.'
                  : 'The secret value (not its ID) from the app registration. It is stored encrypted and never shown again.'}
              </p>
            </div>
            <div>
              <label htmlFor="ms-secret-expires" className={labelClass}>
                Client secret expires on (optional)
              </label>
              <input
                id="ms-secret-expires"
                type="date"
                value={msSecretExpiresOn}
                onChange={(e) => setMsSecretExpiresOn(e.target.value)}
                className="form-input w-48"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                The &ldquo;Expires&rdquo; date Entra ID shows beside the secret. Administrators are emailed 30 days and
                7 days before it, and on the day; an expired secret stops every account change. Update it whenever you
                replace the secret.
              </p>
            </div>
            <div>
              <label htmlFor="ms-domain" className={labelClass}>
                Domain
              </label>
              <input
                id="ms-domain"
                type="text"
                value={msDomain}
                onChange={(e) => setMsDomain(e.target.value)}
                placeholder="firedept.org"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Must match the department email domain in Organization Settings, and be a verified domain in Microsoft
                365. Accounts are created at those addresses.
              </p>
            </div>
            <div>
              <label htmlFor="ms-location" className={labelClass}>
                Usage location
              </label>
              <input
                id="ms-location"
                type="text"
                maxLength={2}
                value={msUsageLocation}
                onChange={(e) => setMsUsageLocation(e.target.value)}
                placeholder="US"
                className="form-input w-24"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                The two-letter country every new account gets. Microsoft will not license an account without one.
              </p>
            </div>
            <div>
              <label htmlFor="ms-sku" className={labelClass}>
                License SKU ID (optional)
              </label>
              <input
                id="ms-sku"
                type="text"
                value={msLicenseSkuId}
                onChange={(e) => setMsLicenseSkuId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                The license each new account is given; without one it has no mailbox. Leave empty if a group below
                licenses its members (group-based licensing). <strong>Test</strong> shows how many are left.
              </p>
            </div>
            <div>
              <label htmlFor="ms-groups" className={labelClass}>
                Add new members to these groups (optional)
              </label>
              <textarea
                id="ms-groups"
                rows={3}
                value={msGroups}
                onChange={(e) => setMsGroups(e.target.value)}
                placeholder={'members@firedept.org\n00000000-0000-0000-0000-000000000000'}
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                One per line, up to 20: a Microsoft 365 group&apos;s address, or a security group&apos;s object ID.
                Distribution lists, mail-enabled security groups and dynamic groups cannot be used; Test rejects them.
              </p>
            </div>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={suspendOnRetirement}
                onChange={(e) => setSuspendOnRetirement(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Block sign-in when a member retires</span>
                <span className="text-theme-text-muted block text-xs">
                  Off by default: a Life member marked Retired keeps their account. When on, the Retired mark blocks the
                  account as a drop does, and removing the mark lifts it. It applies to members marked while it is on;
                  members already marked are not changed when you turn it on or off. A member recorded as deceased
                  always has the account blocked.
                </span>
              </span>
            </label>
            <p className="text-theme-text-muted text-xs">
              In Entra ID, register an application, add a client secret, and grant it these Microsoft Graph application
              permissions with admin consent: <code>User.ReadWrite.All</code>,{' '}
              <code>User-PasswordProfile.ReadWrite.All</code>, <code>User.RevokeSessions.All</code>,{' '}
              <code>GroupMember.ReadWrite.All</code> and, with a license, <code>LicenseAssignment.ReadWrite.All</code>.
              Then assign the application the <strong>User Administrator</strong> role. Each licensed account uses a
              Microsoft 365 license.
            </p>
          </div>
        );

      case 'documenso':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="documenso-token" className={labelClass}>
                API Token
              </label>
              <input
                id="documenso-token"
                type="password"
                value={documensoApiToken}
                onChange={(e) => setDocumensoApiToken(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the current token' : 'api_...'}
                className={inputClass}
                autoComplete="off"
              />
              {/* Documenso cannot connect without a token, so on a connected
                  card one is certainly stored. It is never sent back. */}
              <p className="text-theme-text-muted mt-1 text-xs">
                Create an API token in Documenso under Settings &rarr; API.
                {editingSettings && ' Enter a new one only to replace the token.'}
              </p>
            </div>
            <div>
              <label htmlFor="documenso-base-url" className={labelClass}>
                API Base URL (optional)
              </label>
              <input
                autoComplete="off"
                id="documenso-base-url"
                type="url"
                value={documensoBaseUrl}
                onChange={(e) => setDocumensoBaseUrl(e.target.value.trim())}
                placeholder="https://app.documenso.com/api/v1"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                {editingSettings
                  ? 'Changing it needs the API token for the new address in the same save. To return to Documenso Cloud, enter https://app.documenso.com/api/v1.'
                  : 'Leave blank for Documenso Cloud. Self-hosted instances use https://your-host/api/v1.'}
              </p>
            </div>
            <div>
              <label htmlFor="documenso-webhook-secret" className={labelClass}>
                Webhook Secret (optional)
              </label>
              <input
                id="documenso-webhook-secret"
                type="password"
                value={documensoWebhookSecret}
                onChange={(e) => setDocumensoWebhookSecret(e.target.value)}
                placeholder="Shared secret for inbound webhooks"
                className={inputClass}
                autoComplete="off"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Set a secret to auto-advance a prospect&apos;s signing stage when they finish signing.
                {editingSettings && ' Leave it blank to keep the saved secret, if one was entered.'} Add this Webhook
                URL in Documenso (send it as the <code>X-Documenso-Secret</code> header):
              </p>
              <code className="bg-theme-surface-secondary text-theme-text-secondary mt-1 block rounded px-2 py-1 text-xs break-all">
                {webhookCallbackUrl('documenso', integration.id)}
              </code>
            </div>
          </div>
        );

      case 'calcom':
        return (
          <div className="space-y-3">
            <div>
              <label htmlFor="calcom-key" className={labelClass}>
                API Key
              </label>
              <input
                id="calcom-key"
                type="password"
                value={calcomApiKey}
                onChange={(e) => setCalcomApiKey(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the current key' : 'cal_...'}
                className={inputClass}
                autoComplete="off"
              />
              {/* Cal.com cannot connect without a key, so on a connected card
                  one is certainly stored. It is never sent back. */}
              <p className="text-theme-text-muted mt-1 text-xs">
                Create an API key in Cal.com under Settings &rarr; Developer &rarr; API keys.
                {editingSettings && ' Enter a new one only to replace the key.'}
              </p>
            </div>
            <div>
              <label htmlFor="calcom-base-url" className={labelClass}>
                API Base URL (optional)
              </label>
              <input
                autoComplete="off"
                id="calcom-base-url"
                type="url"
                value={calcomBaseUrl}
                onChange={(e) => setCalcomBaseUrl(e.target.value.trim())}
                placeholder="https://api.cal.com/v1"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                {editingSettings
                  ? 'Changing it needs the API key for the new address in the same save. To return to Cal.com Cloud, enter https://api.cal.com/v1.'
                  : 'Leave blank for Cal.com Cloud. Self-hosted instances use https://your-host/api/v1.'}
              </p>
            </div>
            <div>
              <label htmlFor="calcom-webhook-secret" className={labelClass}>
                Webhook Secret (optional)
              </label>
              <input
                id="calcom-webhook-secret"
                type="password"
                value={calcomWebhookSecret}
                onChange={(e) => setCalcomWebhookSecret(e.target.value)}
                placeholder="Signing secret for inbound webhooks"
                className={inputClass}
                autoComplete="off"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Set a secret to auto-advance a prospect&apos;s interview stage once their meeting has finished.
                {editingSettings && ' Leave it blank to keep the saved secret, if one was entered.'} Add this URL as a
                Cal.com webhook (MEETING_ENDED) using the same secret:
              </p>
              <code className="bg-theme-surface-secondary text-theme-text-secondary mt-1 block rounded px-2 py-1 text-xs break-all">
                {webhookCallbackUrl('calcom', integration.id)}
              </code>
            </div>
          </div>
        );

      case 'claude-mcp':
        return (
          <div className="space-y-3">
            <div className="alert-info text-xs">
              Member records never carry personal information through this connection &mdash; phone numbers, email
              addresses, home addresses, dates of birth, emergency contacts and medical results are stripped whatever is
              chosen below, and free text is scrubbed of phone numbers and email addresses. Other personal details
              someone typed into a published document or note are not detectable and will pass through, so keep them out
              of published content. After connecting, an IT administrator issues the service key from the card.
            </div>
            <div>
              <label htmlFor="mcp-access-mode" className={labelClass}>
                Access
              </label>
              <select
                id="mcp-access-mode"
                value={mcpAccessMode}
                onChange={(e) => setMcpAccessMode(e.target.value === 'read_write' ? 'read_write' : 'read_only')}
                className={inputClass}
              >
                <option value="read_only">Read-only</option>
                <option value="read_write">Read and write</option>
              </select>
              <p className="text-theme-text-muted mt-1 text-xs">
                Read and write lets Claude create draft events, meeting action items and pending reorder requests for a
                person to review. It never publishes, approves or sends anything.
              </p>
            </div>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={mcpExposeFinance}
                onChange={(e) => setMcpExposeFinance(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Share finance totals</span>
                <span className="text-theme-text-muted block text-xs">
                  Fiscal years, budget lines and the treasurer&apos;s report in published minutes. Off by default.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={mcpExposeMedical}
                onChange={(e) => setMcpExposeMedical(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Share medical screening status</span>
                <span className="text-theme-text-muted block text-xs">
                  Whether a member is current on each screening and when it lapses &mdash; never a result, provider or
                  note. Off by default because it can indicate protected health information.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={mcpExposeFullSchedule}
                onChange={(e) => setMcpExposeFullSchedule(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Share the full duty schedule</span>
                <span className="text-theme-text-muted block text-xs">
                  Every shift and its assignments, as a scheduling manager sees them. Off by default: Claude then sees
                  only shifts open to all members, which is what any eligible member can see.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={mcpExposeMedicalSupplies}
                onChange={(e) => setMcpExposeMedicalSupplies(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Share medical supply inventory</span>
                <span className="text-theme-text-muted block text-xs">
                  Medical stock counts, items below their reorder point and lots that are expiring or expired.
                  Read-only: Claude cannot request a reorder of a medical item. A member&apos;s own connection also
                  needs medical inventory access. Off by default.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={mcpOauthEnabled}
                onChange={(e) => setMcpOauthEnabled(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary text-sm">Let members connect with their own account</span>
                <span className="text-theme-text-muted block text-xs">
                  Members sign in and approve a client such as the claude.ai connector themselves. A member&apos;s
                  connection reaches only what that member can see in The Logbook, within the switches above. Needs the
                  server&apos;s OAuth setting (MCP_OAUTH_ENABLED) and at least one client registered from the card. Off
                  by default.
                </span>
              </span>
            </label>
          </div>
        );

      case 'paypal':
        return (
          <div className="space-y-3">
            <div className="alert-info text-xs">
              Logbook never takes a payment. This connection only lets PayPal tell us what your Business account
              received, so store orders whose order number appears in the payment reference settle themselves.
            </div>
            <div>
              <label htmlFor="paypal-env" className={labelClass}>
                Environment
              </label>
              <select
                id="paypal-env"
                value={paypalEnvironment}
                onChange={(e) => setPaypalEnvironment(e.target.value)}
                className={inputClass}
              >
                <option value="sandbox">Sandbox (testing)</option>
                <option value="live">Live</option>
              </select>
              <p className="text-theme-text-muted mt-1 text-xs">
                Sandbox and live credentials are not interchangeable &mdash; use the pair that matches this setting.
                {editingSettings && ' Changing it needs the Client ID and Client Secret of that environment’s app.'}
              </p>
            </div>
            <div>
              <label htmlFor="paypal-client-id" className={labelClass}>
                Client ID
              </label>
              <input
                autoComplete="new-password"
                id="paypal-client-id"
                type="password"
                value={paypalClientId}
                onChange={(e) => setPaypalClientId(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the current ID' : 'From your PayPal REST app'}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="paypal-client-secret" className={labelClass}>
                Client Secret
              </label>
              <input
                autoComplete="new-password"
                id="paypal-client-secret"
                type="password"
                value={paypalClientSecret}
                onChange={(e) => setPaypalClientSecret(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the current secret' : 'From your PayPal REST app'}
                className={inputClass}
              />
              {/* As for Zeffy: neither credential is ever sent back. Settings
                  opens only on a connected card, and PayPal cannot connect
                  without both, so there a pair is certainly stored. From
                  Connect the page cannot tell a first connection from a
                  reconnection. */}
              <p className="text-theme-text-muted mt-1 text-xs">
                Create a REST app at developer.paypal.com under Apps &amp; Credentials.
                {editingSettings
                  ? ' Enter new ones only to replace them.'
                  : ' When connecting again after a disconnect, leave it blank to keep the saved secret.'}
              </p>
            </div>
            <div>
              <label htmlFor="paypal-webhook-id" className={labelClass}>
                Webhook ID
              </label>
              <input
                id="paypal-webhook-id"
                type="text"
                value={paypalWebhookId}
                onChange={(e) => setPaypalWebhookId(e.target.value.trim())}
                placeholder="e.g. 8SR123456A789012B"
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Add a webhook on the same REST app subscribed to <strong>Payment capture completed</strong>, then paste
                its ID here. Without it, incoming payments cannot be verified and will be rejected. Use this URL:
              </p>
              <code className="bg-theme-surface-secondary text-theme-text-secondary mt-1 block rounded px-2 py-1 text-xs break-all">
                {webhookCallbackUrl('paypal', integration.id)}
              </code>
            </div>
            <div>
              <label htmlFor="paypal-me-url" className={labelClass}>
                PayPal.Me link (optional)
              </label>
              <input
                id="paypal-me-url"
                type="text"
                value={paypalMeUrl}
                onChange={(e) => setPaypalMeUrl(e.target.value)}
                placeholder="https://paypal.me/yourdept"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="paypal-account-email" className={labelClass}>
                Account email (optional)
              </label>
              <input
                autoComplete="off"
                spellCheck={false}
                id="paypal-account-email"
                type="email"
                value={paypalAccountEmail}
                onChange={(e) => setPaypalAccountEmail(e.target.value)}
                className={inputClass}
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Where members send money when the store is set to use the connected PayPal account (Store &rarr;
                Settings &rarr; Payments). PayPal cannot report these, so enter them here.
              </p>
            </div>
            <label className="text-theme-text-secondary flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={paypalAutoApply}
                onChange={(e) => setPaypalAutoApply(e.target.checked)}
                className="form-checkbox mt-0.5"
              />
              <span>
                Settle orders automatically
                <span className="text-theme-text-muted block text-xs">
                  Only when the reference names one order and the amount equals its balance exactly. Anything else waits
                  for review on the store&apos;s Payments tab.
                </span>
              </span>
            </label>
          </div>
        );

      case 'zeffy':
        return (
          <div className="space-y-3">
            <p className="text-theme-text-secondary text-sm">
              Read-only: the Logbook reads payments and campaigns from Zeffy and never changes anything there. Zeffy
              keeps issuing tax receipts. After connecting, link each campaign under{' '}
              <RouterLink to="/grants/zeffy" className="font-medium underline">
                Grants &amp; Fundraising &rarr; Zeffy
              </RouterLink>
              .
            </p>
            <div>
              <label htmlFor="zeffy-api-key" className={labelClass}>
                API Key
              </label>
              <input
                id="zeffy-api-key"
                type="password"
                value={zeffyApiKey}
                onChange={(e) => setZeffyApiKey(e.target.value)}
                placeholder={editingSettings ? 'Leave blank to keep the current key' : 'Paste the key from Zeffy'}
                className={inputClass}
                autoComplete="off"
              />
              {/* A stored key is never sent back. Settings opens only on a
                  connected card, and Zeffy cannot connect without a key, so
                  there one is certainly stored. From Connect the page cannot
                  tell a first connection from a reconnection, so the note
                  states when a blank box keeps a key. */}
              <p className="text-theme-text-muted mt-1 text-xs">
                The Zeffy organization owner generates it in Zeffy under Settings &rarr; Integrations.
                {editingSettings
                  ? ' Enter a new one only to replace the key.'
                  : ' When connecting again after a disconnect, leave it blank to keep the saved key.'}
              </p>
            </div>
            <div>
              <label htmlFor="zeffy-webhook-secret" className={labelClass}>
                Webhook Signing Secret (optional)
              </label>
              <input
                id="zeffy-webhook-secret"
                type="password"
                value={zeffyWebhookSecret}
                onChange={(e) => setZeffyWebhookSecret(e.target.value)}
                placeholder="whsec_..."
                className={inputClass}
                autoComplete="off"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Without it, payments arrive on the hourly sync. For payments and refunds within seconds, add this URL as
                a webhook in Zeffy&apos;s Integrations dialog, subscribe it to the payment events, and paste the signing
                secret it shows here.
                {editingSettings && ' Leave it blank to keep the saved secret, if one was entered.'}
              </p>
              <code className="bg-theme-surface-secondary text-theme-text-secondary mt-1 block rounded px-2 py-1 text-xs break-all">
                {webhookCallbackUrl('zeffy', integration.id)}
              </code>
            </div>
          </div>
        );

      case MYSQL_DATABASE_TYPE:
        return <MySQLDatabaseForm value={mysqlForm} onChange={setMysqlForm} editing={editingSettings} />;

      default:
        return null;
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-primary h-8 w-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <AdminPageHeader
          title="Integrations"
          description="Connect with external tools like Google Calendar, Slack, and more"
          className="mb-8"
        />

        {/* Stats */}
        <div className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-3" role="region" aria-label="Integration statistics">
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Available Integrations</p>
            <p className="text-theme-text-primary mt-1 text-2xl font-bold">{usableCount}</p>
          </div>
          <div className="card p-4">
            {/* One tile counts both kinds, so it needs a word that covers both:
                the API stores an activated feature as `connected` like any
                other entry, and labelling the total "Connected" reported NFC
                ID Cards as a connection the card itself no longer claims. */}
            <p className="text-theme-text-muted text-xs font-medium uppercase">Active</p>
            <p className="mt-1 text-2xl font-bold text-green-700 dark:text-green-400">{connectedCount}</p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Ready to Set Up</p>
            <p className="mt-1 text-2xl font-bold text-indigo-700 dark:text-indigo-400">{availableCount}</p>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="card mb-6 p-4" role="search" aria-label="Search and filter integrations">
          <div className="flex flex-col items-center gap-4 md:flex-row">
            {/* A floor on the search box: the category pills are a wrapping row
                whose max-content width is the whole set, so without one the
                pills kept their single line and squeezed the search to ~80px
                on a 1024px tablet. With it, the pills wrap instead. */}
            <div className="relative w-full flex-1 md:max-w-md md:min-w-64">
              <Search
                className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 transform"
                aria-hidden="true"
              />
              <label htmlFor="integrations-search" className="sr-only">
                Search integrations
              </label>
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                id="integrations-search"
                type="text"
                aria-label="Search integrations"
                placeholder="Search integrations…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input placeholder-theme-text-muted pr-4 pl-10"
              />
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
              {visibleCategories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  aria-pressed={categoryFilter === cat}
                  className={`touch-target-phone flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors ${
                    categoryFilter === cat
                      ? 'bg-indigo-700 text-white'
                      : 'bg-theme-surface-secondary text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  {cat !== 'all' && CATEGORY_ICONS[cat]}
                  {cat === 'all' ? 'All' : cat}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Integration Cards */}
        <div className="card-grid gap-4">
          {showDelegatedMcpCard && (
            <div className="card p-6" data-testid="integration-card-claude-mcp-delegated">
              <div className="mb-4 flex items-start space-x-3">
                <div className="rounded-lg bg-orange-500/10 p-2 text-orange-800 dark:text-orange-400">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-theme-text-primary font-semibold">Claude (MCP)</h3>
                  <p className="text-theme-text-muted text-sm">
                    Connected. You can issue or revoke the department&apos;s service key.
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  onClick={toggleMcpPanel}
                  disabled={mcpBusy}
                  title={mcpBusy ? 'Wait for the current key request to finish' : undefined}
                  className="touch:min-h-11 flex items-center space-x-1 rounded-lg bg-orange-500/10 px-3 py-1.5 text-sm text-orange-800 transition-colors hover:bg-orange-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:text-orange-400"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Service key</span>
                </button>
              </div>
            </div>
          )}
          {filteredIntegrations.map((integration) => {
            const ui = getUI(integration.integration_type);
            const activation = isActivation(integration.integration_type);
            const calendarProvider = calendarProviderFor(integration.integration_type);
            const historicalImport = integration.integration_type === HISTORICAL_IMPORT.integration_type;
            return (
              <div
                key={integration.id}
                data-testid={`integration-card-${integration.integration_type}`}
                className="stat-card transition hover:border-indigo-500/30"
              >
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center space-x-3">
                    <div className={`rounded-lg p-2 ${ui.bgColor} ${ui.color}`}>{ui.icon}</div>
                    <div>
                      <h3 className="text-theme-text-primary font-semibold">{integration.name}</h3>
                      <span className="text-theme-text-muted text-xs">{integration.category}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {integration.status === ConnectionStatus.CONNECTED &&
                      (integration.health === 'failing' || integration.health === 'degraded') && (
                        // The backend's health verdict, as on the detail page:
                        // green "Connected" beside failing syncs said otherwise.
                        <span
                          className={`text-theme-text-primary flex items-center space-x-1 rounded-sm border px-2 py-0.5 text-xs ${
                            integration.health === 'failing'
                              ? 'border-red-700/70 bg-red-500/10'
                              : 'border-amber-600/70 bg-amber-500/10'
                          }`}
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          <span>{integration.health === 'failing' ? 'Failing' : 'Recent failure'}</span>
                        </span>
                      )}
                    {integration.status === ConnectionStatus.CONNECTED &&
                      integration.health !== 'failing' &&
                      integration.health !== 'degraded' && (
                        <span className="flex items-center space-x-1 rounded-sm border border-green-500/30 bg-green-500/10 px-2 py-0.5 text-xs text-green-800 dark:text-green-400">
                          {activation ? <Check className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
                          <span>{activation ? 'Active' : 'Connected'}</span>
                        </span>
                      )}
                    {integration.status === 'coming_soon' && (
                      <span className="bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border rounded-sm border px-2 py-0.5 text-xs">
                        Coming Soon
                      </span>
                    )}
                    {integration.contains_phi && (
                      <span className="rounded-sm border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-xs text-rose-700 dark:text-rose-400">
                        PHI
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-theme-text-secondary mb-3 text-sm">{integration.description}</p>
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {ui.features.map((feature) => (
                    <span key={feature} className={`rounded-sm px-2 py-0.5 text-xs ${ui.bgColor} ${ui.color}`}>
                      {feature}
                    </span>
                  ))}
                </div>
                {integration.integration_type === 'ical' &&
                  integration.status === ConnectionStatus.CONNECTED &&
                  canManage && <IcalFeedPanel integrationId={integration.id} />}
                {calendarProvider && integration.status !== 'coming_soon' && canManage && (
                  <CalendarPublishPanel
                    provider={calendarProvider}
                    integration={integration}
                    onUpdated={(updated) =>
                      setIntegrations((prev) => prev.map((i) => (i.id === updated.id ? updated : i)))
                    }
                    onDisconnected={() => {
                      void loadIntegrations();
                    }}
                  />
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  {historicalImport && (
                    <RouterLink
                      to="/integrations/historical-import"
                      aria-label={`Open ${integration.name}`}
                      className="touch:min-h-11 flex items-center rounded-lg bg-indigo-600/20 px-4 py-1.5 text-sm text-indigo-700 transition-colors hover:bg-indigo-600/30"
                    >
                      <span>Open</span>
                    </RouterLink>
                  )}
                  {integration.integration_type === MYSQL_DATABASE_TYPE && canImportHistory && (
                    <RouterLink
                      to="/integrations/mysql-database"
                      aria-label={`Open ${integration.name}`}
                      className="touch:min-h-11 flex items-center rounded-lg bg-indigo-600/20 px-4 py-1.5 text-sm text-indigo-700 transition-colors hover:bg-indigo-600/30"
                    >
                      <span>Open</span>
                    </RouterLink>
                  )}
                  {integration.status !== 'coming_soon' && !historicalImport && canManage && (
                    <RouterLink
                      to={`/integrations/${integration.id}`}
                      aria-label={`${integration.name} health and run history`}
                      className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm transition-colors"
                    >
                      <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Details</span>
                    </RouterLink>
                  )}
                  {integration.status === ConnectionStatus.CONNECTED &&
                    integration.integration_type === 'claude-mcp' &&
                    (canManage || canIssueKeys) && (
                      <button
                        onClick={toggleMcpPanel}
                        disabled={mcpBusy}
                        title={mcpBusy ? 'Wait for the current key request to finish' : undefined}
                        className="touch:min-h-11 flex items-center space-x-1 rounded-lg bg-orange-500/10 px-3 py-1.5 text-sm text-orange-800 transition-colors hover:bg-orange-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:text-orange-400"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Service key</span>
                      </button>
                    )}
                  {integration.status === ConnectionStatus.CONNECTED && canManage && (
                    <>
                      {(integration.integration_type === 'claude-mcp' ||
                        integration.integration_type === 'ical' ||
                        integration.integration_type === 'generic-webhook' ||
                        integration.integration_type === 'zeffy' ||
                        integration.integration_type === MYSQL_DATABASE_TYPE ||
                        integration.integration_type === 'paypal' ||
                        integration.integration_type === 'calcom' ||
                        integration.integration_type === 'documenso' ||
                        integration.integration_type === 'salesforce' ||
                        integration.integration_type === 'nws-weather' ||
                        WEBHOOK_TYPES.has(integration.integration_type) ||
                        (isDirectory(integration.integration_type) && canChange(integration.integration_type))) && (
                        <button
                          onClick={() => {
                            resetFormState(integration);
                            setEditingSettings(true);
                            setShowConnectModal(integration.id);
                          }}
                          aria-label={`${integration.name} settings`}
                          className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm transition-colors"
                        >
                          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Settings</span>
                        </button>
                      )}
                      {integration.credential_expiring === true &&
                        typeof integration.credential_days_left === 'number' && (
                          <span className="flex items-center space-x-1 rounded-lg bg-amber-500/10 px-3 py-1.5 text-sm text-amber-800 dark:text-amber-300">
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {integration.credential_days_left < 0
                                ? 'Client secret expired'
                                : integration.credential_days_left === 0
                                  ? 'Client secret expires today'
                                  : `Client secret expires in ${integration.credential_days_left} day${
                                      integration.credential_days_left === 1 ? '' : 's'
                                    }`}
                            </span>
                          </span>
                        )}
                      {(integration.removals_pending ?? 0) > 0 && (
                        <span
                          className="bg-theme-surface-secondary text-theme-text-secondary flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm"
                          title="Cancelled events still in the external calendar. Reconnect to clear any that stay."
                        >
                          {integration.removals_pending} removal{integration.removals_pending === 1 ? '' : 's'} pending
                        </span>
                      )}
                      {isDirectory(integration.integration_type) && googleAttention.length > 0 && (
                        <button
                          onClick={() => setShowGoogleAttention(!showGoogleAttention)}
                          aria-expanded={showGoogleAttention}
                          className="touch:min-h-11 flex items-center space-x-1 rounded-lg bg-amber-500/10 px-3 py-1.5 text-sm text-amber-800 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                        >
                          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{googleAttention.length} need attention</span>
                        </button>
                      )}
                      {isDirectory(integration.integration_type) && canChange(integration.integration_type) && (
                        <button
                          onClick={() => {
                            void handleLinkExistingGoogle();
                          }}
                          disabled={linkingGoogle}
                          className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {linkingGoogle ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Link className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Link existing members</span>
                        </button>
                      )}
                      {integration.integration_type === 'salesforce' && (
                        <button
                          onClick={() => setShowSyncPanel(!showSyncPanel)}
                          className="touch:min-h-11 flex items-center space-x-1 rounded-lg bg-blue-500/10 px-3 py-1.5 text-sm text-blue-700 transition-colors hover:bg-blue-500/20 dark:text-blue-400"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Sync</span>
                        </button>
                      )}
                      {integration.integration_type === 'calcom' && (
                        <button
                          onClick={() => {
                            void handleToggleBookings();
                          }}
                          className="touch:min-h-11 flex items-center space-x-1 rounded-lg bg-slate-500/10 px-3 py-1.5 text-sm text-slate-700 transition-colors hover:bg-slate-500/20 dark:text-slate-300"
                        >
                          <CalendarClock className="h-3.5 w-3.5" />
                          <span>Bookings</span>
                        </button>
                      )}
                      {!activation && (
                        <button
                          onClick={() => {
                            void handleTestConnection(integration.id);
                          }}
                          aria-label={`Test ${integration.name}`}
                          disabled={testingIds.has(integration.id)}
                          className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <Bell className="h-3.5 w-3.5" />
                          <span>Test</span>
                        </button>
                      )}
                      {canChange(integration.integration_type) &&
                        !OAUTH_PANEL_TYPES.has(integration.integration_type) && (
                          <button
                            onClick={() => {
                              void handleDisconnect(integration.id);
                            }}
                            // Disconnecting the Claude integration unmounts the key
                            // panel; mid-issue that would lose the one-time plaintext.
                            disabled={mcpBusy && integration.integration_type === 'claude-mcp'}
                            aria-label={`${activation ? 'Deactivate' : 'Disconnect'} ${integration.name}`}
                            title={
                              mcpBusy && integration.integration_type === 'claude-mcp'
                                ? 'Wait for the current key request to finish'
                                : undefined
                            }
                            className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm transition-colors"
                          >
                            <Settings className="h-3.5 w-3.5" />
                            <span>{activation ? 'Deactivate' : 'Disconnect'}</span>
                          </button>
                        )}
                    </>
                  )}
                  {integration.status === 'available' && canManage && !canChange(integration.integration_type) && (
                    <span className="text-theme-text-muted text-xs">An organization administrator connects this</span>
                  )}
                  {integration.status === 'available' &&
                    !historicalImport &&
                    canChange(integration.integration_type) &&
                    !OAUTH_PANEL_TYPES.has(integration.integration_type) && (
                      <button
                        type="button"
                        data-integration-connect={integration.id}
                        aria-label={`${activation ? 'Activate' : 'Connect'} ${integration.name}`}
                        onClick={() => {
                          resetFormState(integration);
                          setShowConnectModal(integration.id);
                        }}
                        className="touch:min-h-11 flex items-center space-x-1 rounded-lg bg-indigo-600/20 px-4 py-1.5 text-sm text-indigo-700 transition-colors hover:bg-indigo-600/30"
                      >
                        {activation ? <Check className="h-3.5 w-3.5" /> : <Plug className="h-3.5 w-3.5" />}
                        <span>{activation ? 'Activate' : 'Connect'}</span>
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Claude (MCP) service key panel */}
        {showMcpPanel &&
          (showDelegatedMcpCard ||
            integrations.some(
              (i) => i.integration_type === 'claude-mcp' && i.status === ConnectionStatus.CONNECTED
            )) && (
            <>
              <McpServiceKeyPanel onClose={() => setShowMcpPanel(false)} onBusyChange={setMcpPanelBusy} />
              <McpOAuthPanel onBusyChange={setMcpOAuthBusy} configVersion={mcpConfigVersion} />
            </>
          )}

        {/* Directory accounts needing attention */}
        {showGoogleAttention && googleWorkspaceConnected && googleAttention.length > 0 && (
          <div className="card mt-6 p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="rounded-lg bg-amber-500/10 p-2 text-amber-800 dark:text-amber-300">
                  <AlertCircle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="text-theme-text-primary font-semibold">{directoryName} accounts needing attention</h3>
                  <p className="text-theme-text-muted text-xs">
                    Open a member to see the reason and retry. Anything waiting over a day is also emailed to
                    administrators each morning.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowGoogleAttention(false)}
                className="text-theme-text-muted hover:text-theme-text-primary"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ul
              className="divide-theme-surface-border divide-y"
              aria-label={`${directoryName} accounts needing attention`}
            >
              {googleAttention.map((item) => (
                <li key={item.user_id} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <RouterLink
                        to={`/members/${item.user_id}`}
                        className="text-theme-text-primary text-sm font-medium underline"
                      >
                        {item.member_name}
                      </RouterLink>
                      <p className="text-theme-text-secondary text-xs wrap-break-word">
                        {item.label} · {item.primary_email}
                      </p>
                      {item.detail && <p className="text-theme-text-muted text-xs">{item.detail}</p>}
                    </div>
                    <div className="shrink-0 text-right">
                      {item.overdue && (
                        <span className="badge bg-amber-500/10 text-amber-800 dark:text-amber-300">Over a day</span>
                      )}
                      {item.since && (
                        <p className="text-theme-text-muted text-xs">Since {formatDateTime(item.since, tz)}</p>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Cal.com Bookings Panel */}
        {showBookingsPanel &&
          integrations.some((i) => i.integration_type === 'calcom' && i.status === ConnectionStatus.CONNECTED) && (
            <div className="card mt-6 p-6">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <div className="rounded-lg bg-slate-500/10 p-2 text-slate-700 dark:text-slate-300">
                    <CalendarClock className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-theme-text-primary font-semibold">Cal.com Bookings</h3>
                    <p className="text-theme-text-muted text-xs">
                      Upcoming bookings from your connected Cal.com account
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowBookingsPanel(false)}
                  className="text-theme-text-muted hover:text-theme-text-primary"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {loadingBookings ? (
                <div className="flex items-center justify-center py-8" role="status" aria-live="polite">
                  <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
                  <span className="sr-only">Loading bookings…</span>
                </div>
              ) : bookingsFailed ? (
                <p className="alert-danger text-sm" role="alert">
                  The bookings could not be loaded. Close this panel and open it again to retry.
                </p>
              ) : calcomBookings && calcomBookings.length > 0 ? (
                <ul className="divide-theme-surface-border divide-y">
                  {calcomBookings.map((b) => (
                    <li key={b.external_id || `${b.title}-${b.start_time}`} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-theme-text-primary truncate text-sm font-medium">{b.title || 'Booking'}</p>
                          {b.attendee_emails.length > 0 && (
                            <p className="text-theme-text-muted truncate text-xs">{b.attendee_emails.join(', ')}</p>
                          )}
                          {b.location && <p className="text-theme-text-muted truncate text-xs">{b.location}</p>}
                        </div>
                        <div className="shrink-0 text-right">
                          {b.start_time && (
                            <p className="text-theme-text-secondary text-xs">{formatDateTime(b.start_time, tz)}</p>
                          )}
                          {b.status && <span className="text-theme-text-muted text-xs capitalize">{b.status}</span>}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="py-8 text-center">
                  <CalendarClock className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
                  <p className="text-theme-text-secondary text-sm">No upcoming bookings</p>
                </div>
              )}
            </div>
          )}

        {/* Salesforce Sync Panel */}
        {showSyncPanel &&
          integrations.some((i) => i.integration_type === 'salesforce' && i.status === ConnectionStatus.CONNECTED) && (
            <div className="card mt-6 p-6">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <div className="rounded-lg bg-blue-500/10 p-2 text-blue-700 dark:text-blue-400">
                    <RefreshCw className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-theme-text-primary font-semibold">Salesforce Sync</h3>
                    <p className="text-theme-text-muted text-xs">Push data to or pull data from Salesforce</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowSyncPanel(false)}
                  className="text-theme-text-muted hover:text-theme-text-primary"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Push section */}
                <div className="space-y-3">
                  <h4 className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                    <Upload className="h-4 w-4" />
                    Push to Salesforce
                  </h4>
                  <button
                    onClick={() => {
                      void handleSalesforceSync('members');
                    }}
                    disabled={syncing !== null}
                    className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex w-full items-center justify-between rounded-lg px-4 py-2.5 text-sm transition-colors disabled:opacity-50"
                  >
                    <span>Members &rarr; Contacts</span>
                    {syncing === 'members' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Users className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    onClick={() => {
                      void handleSalesforceSync('training');
                    }}
                    disabled={syncing !== null}
                    className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex w-full items-center justify-between rounded-lg px-4 py-2.5 text-sm transition-colors disabled:opacity-50"
                  >
                    <span>Training Records &rarr; Tasks</span>
                    {syncing === 'training' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Clipboard className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    onClick={() => {
                      void handleSalesforceSync('events');
                    }}
                    disabled={syncing !== null}
                    className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex w-full items-center justify-between rounded-lg px-4 py-2.5 text-sm transition-colors disabled:opacity-50"
                  >
                    <span>Events &rarr; Salesforce Events</span>
                    {syncing === 'events' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Calendar className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* Pull section */}
                <div className="space-y-3">
                  <h4 className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                    <Download className="h-4 w-4" />
                    Pull from Salesforce
                  </h4>
                  <button
                    onClick={() => {
                      void handleSalesforceSync('pull-contacts');
                    }}
                    disabled={syncing !== null}
                    className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex w-full items-center justify-between rounded-lg px-4 py-2.5 text-sm transition-colors disabled:opacity-50"
                  >
                    <span>Contacts &rarr; Members</span>
                    {syncing === 'pull-contacts' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Users className="h-4 w-4" />
                    )}
                  </button>
                  <div className="mt-2 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3">
                    <p className="text-xs text-blue-700 dark:text-blue-400">
                      Matches contacts to existing members (by ID, then email) and updates their contact details.
                      Members are never created or deleted. Changes apply only when sync direction is Pull or
                      Bidirectional. Salesforce can also send changes as they happen, once a Webhook Secret is set under
                      Settings.
                    </p>
                  </div>
                </div>
              </div>

              {/* Readiness & dry-run preview */}
              <div className="border-theme-surface-border mt-4 border-t pt-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => {
                      void handleCheckReadiness();
                    }}
                    disabled={checkingReadiness}
                    className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:opacity-50"
                  >
                    {checkingReadiness ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ListChecks className="h-3.5 w-3.5" />
                    )}
                    <span>Check readiness</span>
                  </button>
                  <button
                    onClick={() => {
                      void handlePreviewMembers();
                    }}
                    disabled={previewing}
                    className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:opacity-50"
                  >
                    {previewing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                    <span>Preview member sync</span>
                  </button>
                </div>

                {readiness && (
                  <div className="bg-theme-surface-secondary mb-3 rounded-lg p-3 text-xs">
                    <div className="mb-2 flex items-center gap-2">
                      {readiness.ready ? (
                        <span className="flex items-center gap-1 font-medium text-green-700 dark:text-green-400">
                          <CheckCircle2 className="h-4 w-4" />
                          Ready &mdash; sync will not create duplicates
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                          <AlertCircle className="h-4 w-4" />
                          {readiness.connected
                            ? 'Connected, but setup needed for duplicate-free sync'
                            : 'Not connected to Salesforce'}
                        </span>
                      )}
                    </div>
                    {!readiness.connected && readiness.error && (
                      <p className="text-theme-text-muted">{readiness.error}</p>
                    )}
                    {readiness.connected && (
                      <div className="space-y-1">
                        {Object.entries(readiness.objects).map(([name, obj]) => {
                          const ok = obj.missing_fields.length === 0 && !obj.error;
                          return (
                            <div key={name} className="flex items-start gap-2">
                              {ok ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-700 dark:text-green-400" />
                              ) : (
                                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                              )}
                              <div>
                                <span className="text-theme-text-primary font-medium">{name}</span>
                                {obj.error ? (
                                  <span className="text-theme-text-muted"> &mdash; {obj.error}</span>
                                ) : obj.missing_fields.length > 0 ? (
                                  <span className="text-theme-text-muted">
                                    {' '}
                                    &mdash; missing: {obj.missing_fields.join(', ')}
                                  </span>
                                ) : (
                                  <span className="text-theme-text-muted"> &mdash; all fields present</span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                        {!readiness.external_id_fields_ready && (
                          <p className="mt-1 text-amber-700 dark:text-amber-400">
                            Add the missing Logbook_*__c external-ID fields in Salesforce to guarantee duplicate-free
                            sync.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {preview && (
                  <div className="bg-theme-surface-secondary mb-3 rounded-lg p-3 text-xs">
                    <p className="text-theme-text-primary mb-1 font-medium">
                      Member sync preview ({preview.total} member{preview.total === 1 ? '' : 's'})
                    </p>
                    <div className="text-theme-text-secondary flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        <span className="text-theme-text-primary font-medium">{preview.would_create}</span> new
                      </span>
                      <span>
                        <span className="text-theme-text-primary font-medium">{preview.would_update}</span> updated
                      </span>
                      <span>
                        <span className="text-theme-text-primary font-medium">{preview.would_adopt}</span> matched
                        existing
                      </span>
                      <span>
                        <span className="text-theme-text-primary font-medium">{preview.skipped}</span> skipped
                      </span>
                    </div>
                    <p className="text-theme-text-muted mt-1">
                      Nothing has been written. Use &ldquo;Members &rarr; Contacts&rdquo; above to run the sync.
                    </p>
                  </div>
                )}

                <p className="text-theme-text-muted text-xs">
                  With automatic sync on, a sync also runs every 30 minutes in the sync direction: &ldquo;Push&rdquo;
                  sends members, training and events, &ldquo;Pull&rdquo; applies Contacts changed since the last sync to
                  members, and &ldquo;Bidirectional&rdquo; does both.
                </p>
              </div>

              {/* How Salesforce signs in */}
              <div className="border-theme-surface-border mt-4 border-t pt-4">
                <h4 className="text-theme-text-primary mb-1 text-sm font-medium">Sign-in method</h4>
                <p className="text-theme-text-muted mb-3 text-xs">
                  Connected with &ldquo;Connect with Salesforce&rdquo; or a pasted refresh token, the integration signs
                  in as the person who connected it. Switch to client credentials to sign in as your Connected App
                  instead, so syncing does not depend on one person&apos;s account.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void handleSwitchSalesforceToClientCredentials();
                  }}
                  disabled={switchingSfAuth}
                  className="bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:opacity-50"
                >
                  {switchingSfAuth ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  <span>Switch to Client Credentials</span>
                </button>
              </div>
            </div>
          )}

        {delegatedMcpError && !showDelegatedMcpCard && (
          <div className="alert-danger mt-6 flex items-start gap-2" role="alert" data-testid="mcp-delegated-error">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                The Claude (MCP) status could not be loaded, so the service key cannot be managed right now.
              </p>
              <button
                type="button"
                onClick={() => setDelegatedMcpAttempt((n) => n + 1)}
                className="mt-2 text-xs underline"
              >
                Try again
              </button>
            </div>
          </div>
        )}

        {loadFailed && (
          <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
            <p>The integrations could not be loaded.</p>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                setLoading(true);
                void loadIntegrations();
              }}
            >
              Try again
            </button>
          </div>
        )}

        {!loadFailed && filteredIntegrations.length === 0 && !showDelegatedMcpCard && !delegatedMcpError && (
          <div className="py-12 text-center">
            <Plug className="text-theme-text-muted mx-auto mb-4 h-12 w-12" />
            <p className="text-theme-text-secondary text-lg">No integrations match your search</p>
            <p className="text-theme-text-muted mt-1 text-sm">Try a different search term or category filter</p>
          </div>
        )}

        {/* Connect Modal */}
        {showConnectModal &&
          selectedIntegration &&
          (() => {
            const ui = getUI(selectedIntegration.integration_type);
            const activation = isActivation(selectedIntegration.integration_type);
            const hasConfigForm =
              WEBHOOK_TYPES.has(selectedIntegration.integration_type) ||
              CONFIG_TYPES.has(selectedIntegration.integration_type);

            return (
              <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain">
                <div className="flex min-h-screen items-center justify-center px-4">
                  <div className="modal-overlay" aria-hidden="true" />
                  <DialogPanel
                    onClose={() => {
                      setShowConnectModal(null);
                      resetFormState();
                    }}
                    className="relative w-full max-w-lg"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="integration-connect-title"
                  >
                    <div className="px-6 pt-5 pb-4">
                      <div className="mb-4 flex items-center justify-between">
                        <div className="flex items-center space-x-3">
                          <div className={`rounded-lg p-2 ${ui.bgColor} ${ui.color}`}>{ui.icon}</div>
                          <h3 id="integration-connect-title" className="text-theme-text-primary text-lg font-medium">
                            {editingSettings
                              ? `${selectedIntegration.name} settings`
                              : `${activation ? 'Activate' : 'Connect'} ${selectedIntegration.name}`}
                          </h3>
                        </div>
                        <button
                          data-dialog-close
                          onClick={() => {
                            setShowConnectModal(null);
                            resetFormState();
                          }}
                          className="text-theme-text-muted hover:text-theme-text-primary"
                          aria-label="Close"
                        >
                          <X className="h-5 w-5" />
                        </button>
                      </div>

                      <p className="text-theme-text-secondary mb-4 text-sm">{selectedIntegration.description}</p>

                      {/* Integration-specific config form */}
                      {hasConfigForm && <div className="mb-4">{renderConfigForm(selectedIntegration)}</div>}

                      {/* Features list for non-config integrations */}
                      {!hasConfigForm && (
                        <div className="mb-4 space-y-3">
                          <h4 className="text-theme-text-primary text-sm font-medium">
                            {activation ? 'What this turns on:' : 'Features included:'}
                          </h4>
                          {ui.features.map((feature) => (
                            <div key={feature} className="flex items-center space-x-2">
                              <Check className="h-4 w-4 text-green-700 dark:text-green-400" />
                              <span className="text-theme-text-secondary text-sm">{feature}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-3">
                        <div className="flex items-start space-x-2">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700" />
                          <p className="text-sm text-indigo-700">
                            {editingSettings
                              ? isDirectory(selectedIntegration.integration_type)
                                ? 'Saved settings apply to the next member converted. Accounts already created are not changed.'
                                : selectedIntegration.integration_type === 'ical'
                                  ? 'Saved settings apply the next time a subscribed calendar refreshes. The feed link does not change.'
                                  : selectedIntegration.integration_type === 'paypal'
                                    ? 'Saved settings apply to the next payment PayPal reports. The webhook address does not change.'
                                    : selectedIntegration.integration_type === 'zeffy'
                                      ? 'A new key or signing secret is used from the next sync or webhook message. Linked campaigns and the webhook address do not change.'
                                      : selectedIntegration.integration_type === MYSQL_DATABASE_TYPE
                                        ? 'Saved settings are used the next time The Logbook reads the other database.'
                                        : selectedIntegration.integration_type === 'calcom'
                                          ? 'A new key or base URL is used from the next booking lookup, and a new webhook secret from the next message Cal.com sends. The webhook address does not change.'
                                          : selectedIntegration.integration_type === 'salesforce'
                                            ? 'Saved settings apply from the next sync. The connected org does not change: to move to another org, disconnect and connect again.'
                                            : selectedIntegration.integration_type === 'documenso'
                                              ? 'A new token or base URL is used from the next request to Documenso, and a new webhook secret from the next message Documenso sends. The webhook address does not change.'
                                              : "Saved settings apply to the next request a client makes. The service key and members' connections are kept."
                              : activation
                                ? 'Activating turns this feature on for your organization. You can deactivate it at any time.'
                                : 'Connecting turns this integration on for your organization. You can disconnect it at any time.'}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="bg-theme-input-bg flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                      <button
                        onClick={() => {
                          setShowConnectModal(null);
                          resetFormState();
                        }}
                        className="border-theme-input-border text-theme-text-secondary hover:bg-theme-input-bg rounded-lg border px-4 py-2 transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        data-testid={editingSettings ? 'settings-submit' : 'connect-submit'}
                        onClick={() => {
                          if (editingSettings) {
                            void handleSaveSettings(selectedIntegration.id);
                          } else {
                            void handleConnect(selectedIntegration.id);
                          }
                        }}
                        disabled={connecting}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {editingSettings
                          ? connecting
                            ? 'Saving…'
                            : 'Save settings'
                          : activation
                            ? connecting
                              ? 'Activating…'
                              : 'Activate'
                            : connecting
                              ? 'Connecting…'
                              : 'Connect'}
                      </button>
                    </div>
                  </DialogPanel>
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};

export default IntegrationsPage;
