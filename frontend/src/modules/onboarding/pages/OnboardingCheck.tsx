import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Database, Server, Shield, Wrench, Clock, CheckCircle2 } from 'lucide-react';
import { apiClient } from '../services/api-client';
import { HealthStatus, ConnectionStatus } from '../../../constants/enums';

interface ServiceStatus {
  name: string;
  status: ConnectionStatus | 'degraded' | 'unverified';
  message?: string | undefined;
  optional?: boolean | undefined;
}

type CheckResult = 'ready' | 'degraded' | 'waiting' | 'unhealthy';

interface StartupInfo {
  phase: string;
  message: string;
  ready: boolean;
  detailed_message?: string;
  migrations?: {
    total: number;
    completed: number;
    current: string | null;
    progress_percent: number;
  };
  uptime_seconds: number;
  errors?: string[] | null;
}

const MAX_RETRIES = 20; // 20 minutes total - allows for MySQL init + migrations
const CHECK_INTERVAL = 60000; // Check every 60 seconds (1 minute)
const SKIP_AVAILABLE_AFTER = 5; // Show skip option after 5 attempts (~5 minutes)

const OnboardingCheck: React.FC = () => {
  const [error, setError] = useState<string | null>(null);
  const [services, setServices] = useState<ServiceStatus[]>([
    { name: 'Backend API', status: ConnectionStatus.CHECKING },
    { name: 'Database', status: ConnectionStatus.CHECKING },
    { name: 'Cache (Redis)', status: ConnectionStatus.CHECKING, optional: true },
  ]);
  const [retryCount, setRetryCount] = useState(0);
  const [isWaiting, setIsWaiting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Connecting to services...');
  const [checkResult, setCheckResult] = useState<CheckResult>('waiting');
  const [elapsedTime, setElapsedTime] = useState(0);
  const [showSkipOption, setShowSkipOption] = useState(false);
  const [startupInfo, setStartupInfo] = useState<StartupInfo | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [migrationStartTime, setMigrationStartTime] = useState<number | null>(null);
  const [lastMigrationCount, setLastMigrationCount] = useState<number>(0);
  const [currentTipIndex, setCurrentTipIndex] = useState(0);
  const [showWhatsHappening, setShowWhatsHappening] = useState(false);
  const navigate = useNavigate();

  // Refs to break the runCheck -> startupInfo -> runCheck dependency cycle.
  // Without these, updating startupInfo recreates runCheck via useCallback deps,
  // which re-triggers the useEffect, spawning duplicate polling chains.
  const startupInfoRef = useRef<StartupInfo | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Educational tips to show while waiting
  const educationalTips = [
    {
      icon: '👥',
      title: 'Member Management',
      content: 'Track your department roster, certifications, and contact information all in one place.',
    },
    {
      icon: '📚',
      title: 'Training & Certifications',
      content: 'Keep records of all training sessions, certifications, and upcoming renewal dates.',
    },
    {
      icon: '🗳️',
      title: 'Elections & Voting',
      content: 'Run secure department elections with automated ballot distribution and vote tallying.',
    },
    {
      icon: '📅',
      title: 'Event Management',
      content: 'Schedule meetings, drills, and events with automatic notifications and RSVP tracking.',
    },
    {
      icon: '🚒',
      title: 'Apparatus & Equipment',
      content: 'Maintain detailed records of all apparatus, equipment checks, and maintenance schedules.',
    },
    {
      icon: '📦',
      title: 'Inventory Tracking',
      content: 'Monitor supply levels, track usage, and set reorder alerts for critical items.',
    },
    {
      icon: '🔒',
      title: 'HIPAA-Oriented Security',
      content: 'Built with HIPAA requirements in mind - encrypted data, audit logs, and role-based access control.',
    },
    {
      icon: '📊',
      title: 'Reporting & Analytics',
      content: 'Generate compliance reports, training summaries, and department statistics with ease.',
    },
  ];

  // Keep startupInfo ref in sync with state
  useEffect(() => {
    startupInfoRef.current = startupInfo;
  }, [startupInfo]);

  // Clean up polling timeout on unmount
  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  // Track elapsed time
  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedTime((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Rotate educational tips every 15 seconds while waiting
  useEffect(() => {
    if (isWaiting || (startupInfo && !startupInfo.ready)) {
      const tipRotation = setInterval(() => {
        setCurrentTipIndex((prev) => (prev + 1) % educationalTips.length);
      }, 15000); // Change tip every 15 seconds
      return () => clearInterval(tipRotation);
    }
    return undefined;
  }, [isWaiting, startupInfo, educationalTips.length]);

  // Show skip option after certain attempts
  useEffect(() => {
    if (retryCount >= SKIP_AVAILABLE_AFTER) {
      setShowSkipOption(true);
    }
  }, [retryCount]);

  // Track migration progress for ETA calculation
  useEffect(() => {
    if (startupInfo?.phase === 'migrations' && startupInfo?.migrations) {
      const { completed } = startupInfo.migrations;

      // Start timer when first migration completes
      if (completed > 0 && !migrationStartTime) {
        setMigrationStartTime(Date.now());
        setLastMigrationCount(completed);
      }

      // Update count when migrations progress
      if (completed > lastMigrationCount) {
        setLastMigrationCount(completed);
      }
    }
  }, [startupInfo, migrationStartTime, lastMigrationCount]);

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  };

  // Convert technical migration names to user-friendly feature descriptions
  const getMigrationFeatureMessage = (migrationName: string | null): string => {
    if (!migrationName) return 'Setting up database...';

    const name = migrationName.toLowerCase();

    // Map migration keywords to user-friendly feature messages
    if (name.includes('notification')) return '📬 Setting up notification system';
    if (name.includes('training')) return '📚 Preparing training & certification tracking';
    if (name.includes('election') || name.includes('voting') || name.includes('ballot') || name.includes('candidate'))
      return '🗳️ Configuring elections & voting system';
    if (name.includes('event') || name.includes('rsvp')) return '📅 Setting up event management & RSVPs';
    if (name.includes('apparatus') || name.includes('equipment'))
      return '🚒 Configuring apparatus & equipment tracking';
    if (name.includes('inventory')) return '📦 Setting up inventory management';
    if (name.includes('location')) return '📍 Configuring location management';
    if (name.includes('external') && name.includes('training')) return '🎓 Setting up external training integration';
    if (name.includes('email') || name.includes('template')) return '✉️ Configuring email templates';
    if (name.includes('portal')) return '🌐 Setting up public portal';
    if (name.includes('user') || name.includes('organization') || name.includes('role'))
      return '👥 Creating membership & organization system';
    if (name.includes('audit') || name.includes('security')) return '🔒 Setting up security & audit logs';
    if (name.includes('index') || name.includes('performance')) return '⚡ Optimizing database performance';

    // Default message for migrations we don't recognize
    return '⚙️ Configuring database tables';
  };

  // Get detailed phase information with icon and description
  const getPhaseDetails = (phase: string) => {
    const phases: Record<string, { icon: React.ReactNode; title: string; description: string }> = {
      preflight: {
        icon: <CheckCircle2 className="h-5 w-5" />,
        title: 'Preflight Checks',
        description: 'Verifying environment configuration and system requirements',
      },
      security: {
        icon: <Shield className="h-5 w-5" />,
        title: 'Security Validation',
        description: 'Verifying encryption keys and security configuration',
      },
      database: {
        icon: <Database className="h-5 w-5" />,
        title: 'Database Connection',
        description: 'Establishing connection to MySQL database (may retry while database initializes)',
      },
      migrations: {
        icon: <Wrench className="h-5 w-5" />,
        title: 'Database Setup',
        description:
          'Preparing your intranet with membership, training, events, elections, inventory, and audit capabilities',
      },
      services: {
        icon: <Server className="h-5 w-5" />,
        title: 'Service Initialization',
        description: 'Starting Redis cache, GeoIP service, and running validations in parallel',
      },
      redis: {
        icon: <Server className="h-5 w-5" />,
        title: 'Cache Connection',
        description: 'Connecting to Redis cache service',
      },
      ready: {
        icon: <CheckCircle2 className="h-5 w-5" />,
        title: 'Ready',
        description: 'All systems ready',
      },
    };
    return (
      phases[phase] || {
        icon: <Clock className="h-5 w-5" />,
        title: 'Initializing',
        description: 'Preparing backend services',
      }
    );
  };

  // Calculate estimated time remaining for migrations
  const getEstimatedTimeRemaining = (): string | null => {
    if (!startupInfo?.migrations || !migrationStartTime) return null;

    const { completed, total } = startupInfo.migrations;
    if (completed === 0 || completed === total) return null;

    const elapsed = (Date.now() - migrationStartTime) / 1000; // seconds
    const avgTimePerMigration = elapsed / completed;
    const remaining = (total - completed) * avgTimePerMigration;

    if (remaining < 5) return 'less than 5 seconds';
    if (remaining < 60) return `~${Math.round(remaining)} seconds`;
    return `~${Math.round(remaining / 60)} minute${Math.round(remaining / 60) > 1 ? 's' : ''}`;
  };

  const updateServiceStatus = useCallback((serviceName: string, status: ServiceStatus['status'], message?: string) => {
    setServices((prev) => prev.map((s) => (s.name === serviceName ? { ...s, status, message } : s)));
  }, []);

  const checkServices = useCallback(async (): Promise<CheckResult> => {
    setIsWaiting(false);

    const healthResponse = await apiClient.checkHealth();

    if (healthResponse.error || !healthResponse.data) {
      updateServiceStatus('Backend API', ConnectionStatus.DISCONNECTED, healthResponse.error || 'Not responding');
      updateServiceStatus('Database', ConnectionStatus.CHECKING);
      updateServiceStatus('Cache (Redis)', ConnectionStatus.CHECKING);
      // Don't clear startupInfo - preserve last known state for user visibility
      return 'waiting';
    }

    const health = healthResponse.data;

    if (health.schema_error) {
      setSchemaError(health.schema_error);
      setError('Database schema is inconsistent and requires a reset.');
      return 'unhealthy';
    }

    // A redacted response cannot identify a failed dependency.
    if (!health.checks) {
      setStartupInfo(null);
      startupInfoRef.current = null;
      updateServiceStatus('Backend API', ConnectionStatus.CONNECTED);
      const dependencyStatus =
        health.ready && health.status === HealthStatus.HEALTHY ? ConnectionStatus.CONNECTED : 'unverified';
      updateServiceStatus('Database', dependencyStatus);
      updateServiceStatus('Cache (Redis)', dependencyStatus);
      if (health.status === HealthStatus.UNHEALTHY) return 'unhealthy';
      if (!health.ready) return 'waiting';
      return health.status === HealthStatus.DEGRADED ? 'degraded' : 'ready';
    }

    // Extract startup info if available
    if (health.startup) {
      setStartupInfo(health.startup as StartupInfo);
      // Update status message based on startup phase
      if (!health.startup.ready) {
        setStatusMessage(health.startup.message || 'Starting up...');
      }
      // Check for startup errors
      if (health.startup.errors && health.startup.errors.length > 0) {
        const hasSchemaError = health.startup.errors.some((e: string) => e.toLowerCase().includes('schema'));
        if (hasSchemaError) {
          setSchemaError('Database schema is inconsistent. This usually happens when migrations fail partway through.');
        }
      }
    }

    // Update Backend API status
    updateServiceStatus('Backend API', ConnectionStatus.CONNECTED, `v${health.version}`);

    const checks = health.checks;

    // Update Database status
    if (checks.database === ConnectionStatus.CONNECTED) {
      updateServiceStatus('Database', ConnectionStatus.CONNECTED);
    } else if (checks.database === ConnectionStatus.DISCONNECTED) {
      updateServiceStatus('Database', ConnectionStatus.DISCONNECTED, 'Starting up...');
    } else {
      updateServiceStatus('Database', ConnectionStatus.ERROR, checks.database);
    }

    // Update Redis status (non-critical)
    if (checks.redis === ConnectionStatus.CONNECTED) {
      updateServiceStatus('Cache (Redis)', ConnectionStatus.CONNECTED);
    } else if (health.status === HealthStatus.DEGRADED && checks.database === ConnectionStatus.CONNECTED) {
      updateServiceStatus('Cache (Redis)', 'degraded', 'Cache unavailable');
    } else if (checks.redis === ConnectionStatus.DISCONNECTED) {
      updateServiceStatus('Cache (Redis)', ConnectionStatus.DISCONNECTED, 'Optional - skipped');
    } else {
      updateServiceStatus('Cache (Redis)', ConnectionStatus.ERROR, 'Optional - failed');
    }

    if (health.status === HealthStatus.UNHEALTHY) return 'unhealthy';
    if (!health.ready || checks.database !== ConnectionStatus.CONNECTED) return 'waiting';
    return health.status === HealthStatus.DEGRADED ? 'degraded' : 'ready';
  }, [updateServiceStatus]);

  const checkOnboardingStatus = useCallback(async () => {
    setStatusMessage('Checking setup status...');
    try {
      const response = await apiClient.getStatus();

      if (response.error || !response.data) {
        setError(
          response.error ||
            'Could not check setup status. The server is running, but its status check returned an error.'
        );
        return;
      }

      const status = response.data as { needs_onboarding?: boolean } | undefined;

      if (status?.needs_onboarding) {
        void navigate('/onboarding/prepare');
      } else {
        void navigate('/login');
      }
    } catch (err) {
      console.error('Error checking onboarding status:', err);
      setError('Could not check setup status. Make sure the backend is running, then try again.');
    }
  }, [navigate]);

  const runCheck = useCallback(async () => {
    setStatusMessage('Checking services...');

    const result = await checkServices();
    setCheckResult(result);

    if (result === 'ready') {
      setStatusMessage('Services ready! Redirecting...');
      await checkOnboardingStatus();
    } else if (result === 'degraded') {
      setStatusMessage('Required services are ready');
    } else {
      setRetryCount((prev) => {
        const newCount = prev + 1;

        if (newCount < MAX_RETRIES) {
          setIsWaiting(true);

          // Read from ref to avoid adding startupInfo as a dependency
          // (which would recreate runCheck on every health response, spawning
          //  duplicate polling chains)
          const info = startupInfoRef.current;
          let message =
            result === 'unhealthy'
              ? `Backend is not ready (${newCount}/${MAX_RETRIES})`
              : `Waiting for services... (${newCount}/${MAX_RETRIES})`;
          if (info && !info.ready) {
            message = info.message || message;
            // Add helpful context about migration time
            if (info.phase?.includes('migration')) {
              message += ' (First startup may take 25-30 minutes for database initialization)';
            }
          }
          setStatusMessage(message);

          // Clear any previous timeout to prevent duplicate chains
          if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
          }
          timeoutRef.current = setTimeout(() => {
            void runCheck();
          }, CHECK_INTERVAL);
        } else {
          setError('Services did not start in time. Check that all containers are running, then review the logs.');
        }

        return newCount;
      });
    }
  }, [checkServices, checkOnboardingStatus]);

  const handleSkip = () => {
    // Attempt to proceed anyway - useful if only Redis is down
    void checkOnboardingStatus();
  };

  const handleRetry = () => {
    setError(null);
    setRetryCount(0);
    setElapsedTime(0);
    setShowSkipOption(false);
    setServices([
      { name: 'Backend API', status: ConnectionStatus.CHECKING },
      { name: 'Database', status: ConnectionStatus.CHECKING },
      { name: 'Cache (Redis)', status: ConnectionStatus.CHECKING, optional: true },
    ]);
    void runCheck();
  };

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const getStatusIcon = (status: ServiceStatus['status']) => {
    switch (status) {
      case ConnectionStatus.CONNECTED:
        return <span className="text-theme-accent-green text-xl">✓</span>;
      case ConnectionStatus.DISCONNECTED:
        return <span className="text-theme-accent-yellow animate-pulse text-xl">●</span>;
      case 'degraded':
        return <span className="text-theme-accent-yellow text-xl">●</span>;
      case 'unverified':
        return <span className="text-theme-text-muted text-xl">—</span>;
      case ConnectionStatus.ERROR:
        return <span className="text-theme-accent-red text-xl">✗</span>;
      case ConnectionStatus.CHECKING:
      default:
        return (
          <span className="border-theme-text-primary inline-block h-5 w-5 animate-spin rounded-full border-2 border-t-transparent"></span>
        );
    }
  };

  const getStatusColor = (status: ServiceStatus['status']) => {
    switch (status) {
      case ConnectionStatus.CONNECTED:
        return 'text-theme-accent-green';
      case ConnectionStatus.DISCONNECTED:
      case 'degraded':
        return 'text-theme-accent-yellow';
      case ConnectionStatus.ERROR:
        return 'text-theme-accent-red';
      default:
        return 'text-theme-text-secondary';
    }
  };

  // Calculate progress percentage
  const progressPercent = Math.min((retryCount / MAX_RETRIES) * 100, 100);
  const connectedCount = services.filter((s) => s.status === ConnectionStatus.CONNECTED).length;
  const requiredServices = services.filter((s) => !s.optional);
  const requiredConnected = requiredServices.filter((s) => s.status === ConnectionStatus.CONNECTED).length;

  if (error) {
    return (
      <main
        id="main-content"
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br p-4"
      >
        <div className="card w-full max-w-md p-8 text-center">
          <div className="text-theme-accent-red mb-4 text-6xl">{schemaError ? '🔧' : '⚠️'}</div>
          <h2 className="text-theme-text-primary mb-4 text-2xl font-bold">
            {schemaError ? 'Database Reset Required' : 'Connection Error'}
          </h2>
          <p className="text-theme-text-secondary mb-6">{error}</p>

          {/* Schema error specific instructions */}
          {schemaError && (
            <div className="alert-warning mb-6 text-left">
              <p className="text-theme-alert-warning-title mb-2 text-sm font-semibold">To Fix This Issue:</p>
              <ol className="text-theme-text-secondary list-inside list-decimal space-y-2 text-sm">
                <li>
                  Stop all containers:
                  <code className="bg-theme-alert-warning-bg text-theme-alert-warning-title mt-1 block rounded-sm px-2 py-1 font-mono text-xs">
                    docker compose down -v
                  </code>
                </li>
                <li>
                  Rebuild and start:
                  <code className="bg-theme-alert-warning-bg text-theme-alert-warning-title mt-1 block rounded-sm px-2 py-1 font-mono text-xs">
                    docker compose up --build
                  </code>
                </li>
              </ol>
              <p className="text-theme-text-muted mt-3 text-xs">
                The <code className="text-theme-alert-warning-text">-v</code> flag removes database volumes for a fresh
                start. Since onboarding hasn't completed, no data will be lost.
              </p>
            </div>
          )}

          {/* Show service status even on error */}
          <div className="mb-6 rounded-lg bg-black/20 p-4 text-left">
            <p className="text-theme-text-muted mb-3 text-sm">Service Status:</p>
            {services.map((service) => (
              <div
                key={service.name}
                className="border-theme-nav-border flex items-center justify-between border-b py-2 last:border-0"
              >
                <div className="flex items-center gap-2">
                  <span className="text-theme-text-secondary">{service.name}</span>
                  {service.optional && <span className="text-theme-text-muted text-xs">(optional)</span>}
                </div>
                <div className="flex items-center gap-2">
                  {service.message && (
                    <span className={`text-xs ${getStatusColor(service.status)}`}>{service.message}</span>
                  )}
                  {getStatusIcon(service.status)}
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-3">
            <button
              onClick={handleRetry}
              className="flex-1 rounded-lg bg-linear-to-r from-red-700 to-orange-700 px-6 py-3 font-semibold text-white transition-all duration-300 hover:from-red-800 hover:to-orange-800"
            >
              Try Again
            </button>
            {checkResult !== 'unhealthy' && requiredConnected === requiredServices.length && (
              <button
                onClick={handleSkip}
                className="bg-theme-surface hover:bg-theme-surface-hover text-theme-text-primary flex-1 rounded-lg px-6 py-3 font-semibold transition-all duration-300"
              >
                Continue Anyway
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br p-4">
      <main id="main-content" className="w-full max-w-md">
        <div className="mb-8 text-center">
          {checkResult !== 'degraded' && (
            <div className="mb-4 inline-block h-16 w-16 animate-spin rounded-full border-t-4 border-b-4 border-red-500"></div>
          )}
          <p className="text-theme-text-primary mb-2 text-xl">
            {checkResult === 'degraded' ? 'The Logbook is ready with a warning' : 'Initializing The Logbook'}
          </p>
          <p className="text-theme-text-muted text-sm">{statusMessage}</p>
          <p className="text-theme-text-muted mt-2 text-xs">Time elapsed: {formatTime(elapsedTime)}</p>
        </div>

        {/* Service Status Cards */}
        <div className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-theme-text-primary font-semibold">Service Status</h3>
            <span className="text-theme-text-muted text-sm">
              {connectedCount}/{services.length} ready
            </span>
          </div>

          {services.map((service) => (
            <div
              key={service.name}
              className="border-theme-nav-border flex items-center justify-between border-b py-3 last:border-0"
            >
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="text-theme-text-primary">{service.name}</span>
                  {service.optional && <span className="text-theme-text-muted text-xs">(optional)</span>}
                </div>
                {service.message && (
                  <span className={`text-xs ${getStatusColor(service.status)}`}>{service.message}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-sm ${getStatusColor(service.status)}`}>
                  {service.status === ConnectionStatus.CONNECTED && 'Ready'}
                  {service.status === ConnectionStatus.DISCONNECTED && 'Waiting...'}
                  {service.status === ConnectionStatus.ERROR && 'Error'}
                  {service.status === ConnectionStatus.CHECKING && 'Checking...'}
                  {service.status === 'degraded' && 'Degraded'}
                  {service.status === 'unverified' && 'Not reported'}
                </span>
                {getStatusIcon(service.status)}
              </div>
            </div>
          ))}

          {/* Startup Progress Details */}
          {!startupInfo && isWaiting && (
            <div className="border-theme-nav-border mt-4 border-t pt-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  <div className="bg-theme-alert-info-bg border-theme-alert-info-border rounded-lg border p-2">
                    <div className="text-theme-alert-info-icon animate-pulse">
                      <Server className="h-5 w-5" />
                    </div>
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-theme-alert-info-title mb-1 text-base font-semibold">Waiting for Backend</h3>
                  <p className="text-theme-text-secondary mb-1 text-sm">
                    The backend server is starting up. This process includes initializing services, connecting to the
                    database, and running migrations.
                  </p>
                  <p className="text-theme-text-muted text-xs">
                    First startup can take 25-30 minutes while MySQL initializes and the database migrations create your
                    tables.
                  </p>
                </div>
              </div>
            </div>
          )}
          {startupInfo && !startupInfo.ready && (
            <div className="border-theme-nav-border mt-4 border-t pt-4">
              {(() => {
                const phaseDetails = getPhaseDetails(startupInfo.phase);
                return (
                  <>
                    {/* Current Phase with Icon */}
                    <div className="mb-3 flex items-start gap-3">
                      <div className="mt-0.5 shrink-0">
                        <div className="bg-theme-alert-warning-bg border-theme-alert-warning-border rounded-lg border p-2">
                          <div className="text-theme-alert-warning-icon animate-pulse">{phaseDetails.icon}</div>
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-theme-alert-warning-title mb-1 text-base font-semibold">
                          {phaseDetails.title}
                        </h3>
                        <p className="text-theme-text-secondary mb-1 text-sm">
                          {startupInfo.detailed_message || phaseDetails.description}
                        </p>
                        {startupInfo.message && <p className="text-theme-text-muted text-xs">{startupInfo.message}</p>}
                      </div>
                    </div>

                    {/* Migration progress bar */}
                    {startupInfo.migrations && startupInfo.migrations.total > 0 && (
                      <div className="card-secondary mt-3 p-3">
                        <div className="text-theme-text-muted mb-2 flex items-center justify-between text-xs">
                          <span className="font-medium">Database Migrations</span>
                          <span className="text-theme-alert-warning-title font-semibold">
                            {startupInfo.migrations.completed}/{startupInfo.migrations.total}
                          </span>
                        </div>
                        {startupInfo.migrations.completed === 0 && startupInfo.migrations.total > 0 && (
                          <div className="text-theme-text-muted mb-2 space-y-1 text-xs">
                            <p className="text-theme-alert-warning-title font-medium">
                              Running {startupInfo.migrations.total} database migrations...
                            </p>
                            <p className="text-theme-text-muted">
                              Setting up tables for users, organizations, training records, events, elections,
                              inventory, and audit logs. This only happens on first startup.
                            </p>
                          </div>
                        )}
                        <div className="bg-theme-surface mb-2 h-2.5 w-full rounded-full">
                          <div
                            className="h-2.5 rounded-full bg-linear-to-r from-orange-500 to-yellow-500 transition-all duration-300"
                            style={{
                              width: `${(startupInfo.migrations.completed / startupInfo.migrations.total) * 100}%`,
                            }}
                          ></div>
                        </div>

                        {/* Current feature being set up and ETA */}
                        <div className="space-y-1">
                          <p className="text-theme-alert-warning-text text-sm font-medium">
                            {getMigrationFeatureMessage(startupInfo.migrations.current)}
                          </p>
                          {getEstimatedTimeRemaining() && (
                            <p className="text-theme-text-muted text-xs">
                              <span className="text-theme-text-muted">Est. remaining:</span>{' '}
                              {getEstimatedTimeRemaining()}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {/* Educational Tips - shown while waiting */}
          {(isWaiting || (startupInfo && !startupInfo.ready)) && (
            <div className="border-theme-nav-border mt-4 border-t pt-4">
              <div className="bg-theme-alert-info-bg border-theme-alert-info-border rounded-lg border p-4">
                <div className="flex items-start gap-3">
                  <div className="shrink-0 text-3xl">{educationalTips[currentTipIndex]?.icon}</div>
                  <div className="flex-1">
                    <h4 className="text-theme-alert-info-title mb-1 text-sm font-semibold">
                      {educationalTips[currentTipIndex]?.title}
                    </h4>
                    <p className="text-theme-text-secondary text-xs">{educationalTips[currentTipIndex]?.content}</p>
                  </div>
                </div>
                <div className="mt-3 flex justify-center gap-1">
                  {educationalTips.map((_, index) => (
                    <div
                      key={index}
                      className={`h-1 rounded-full transition-all duration-300 ${
                        index === currentTipIndex ? 'bg-theme-alert-info-icon w-6' : 'bg-theme-surface-border w-1'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {isWaiting && (
            <div className="border-theme-nav-border mt-4 border-t pt-4">
              {/* Retry progress bar */}
              <div className="bg-theme-surface mb-3 h-2 w-full rounded-full">
                <div
                  className="h-2 rounded-full bg-linear-to-r from-red-500 to-orange-500 transition-all duration-500"
                  style={{ width: `${progressPercent}%` }}
                ></div>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-theme-text-muted">
                  Attempt {retryCount}/{MAX_RETRIES}
                </span>
                <span className="text-theme-text-muted">Auto-retrying...</span>
              </div>
              <p className="text-theme-text-muted mt-2 text-xs">
                Services are starting up. Checking every 60 seconds. First deployment can take 25-30 minutes.
              </p>
            </div>
          )}
        </div>

        {checkResult === 'degraded' && (
          <div className="alert-warning mt-4">
            <p className="text-theme-alert-warning-title mb-1 font-semibold">Service health is degraded</p>
            <p className="text-theme-alert-warning-text mb-4 text-sm">
              An optional service is unavailable. You can continue while it is unavailable. See the backend logs for
              details.
            </p>
            <button
              onClick={handleSkip}
              className="w-full rounded-lg bg-linear-to-r from-red-700 to-orange-700 px-6 py-3 font-semibold text-white transition-all duration-300 hover:from-red-800 hover:to-orange-800"
            >
              Continue
            </button>
          </div>
        )}

        {/* What's Happening? - Expandable Help Section */}
        <div className="mt-4">
          <button
            onClick={() => setShowWhatsHappening(!showWhatsHappening)}
            className="card-secondary hover:bg-theme-surface-hover flex w-full items-center justify-between px-4 py-3 transition-all duration-300"
          >
            <span className="text-theme-text-secondary text-sm font-medium">What's happening?</span>
            <span
              className={`text-theme-text-muted transition-transform duration-300 ${showWhatsHappening ? 'rotate-180' : ''}`}
            >
              ▼
            </span>
          </button>

          {showWhatsHappening && (
            <div className="card-secondary mt-2 space-y-3 p-4 text-sm">
              <div>
                <h4 className="text-theme-text-secondary mb-1 font-semibold">🔍 Preflight Checks</h4>
                <p className="text-theme-text-muted text-xs">
                  Verifying that all required environment variables are set and the system has enough resources.
                </p>
              </div>
              <div>
                <h4 className="text-theme-text-secondary mb-1 font-semibold">🗄️ Database Connection</h4>
                <p className="text-theme-text-muted text-xs">
                  Connecting to MySQL. On first startup, MySQL needs to initialize its system tables, which can take 1-2
                  minutes.
                </p>
              </div>
              <div>
                <h4 className="text-theme-text-secondary mb-1 font-semibold">🔧 Database Migrations</h4>
                <p className="text-theme-text-muted text-xs">
                  Creating the database tables for users, training, events, elections, inventory, and more. This only
                  happens on first startup.
                </p>
              </div>
              <div>
                <h4 className="text-theme-text-secondary mb-1 font-semibold">⚡ Service Initialization</h4>
                <p className="text-theme-text-muted text-xs">
                  Starting Redis cache, GeoIP service, and running database validations in parallel to speed up startup.
                </p>
              </div>
              <div>
                <h4 className="text-theme-text-secondary mb-1 font-semibold">⏱️ Expected Timeline</h4>
                <p className="text-theme-text-muted text-xs">
                  • Fresh install: 25-30 minutes (~6 min MySQL init + ~23 min migrations)
                  <br />
                  • Subsequent restarts: 10-30 seconds
                  <br />• The wait time is longest on the very first startup
                </p>
              </div>
              <div className="border-theme-surface-border border-t pt-2">
                <h4 className="text-theme-text-secondary mb-1 font-semibold">🔧 Troubleshooting</h4>
                <p className="text-theme-text-muted mb-2 text-xs">If startup is taking too long, check the logs:</p>
                <code className="bg-theme-surface-secondary text-theme-accent-green block rounded-sm p-2 font-mono text-xs">
                  docker compose logs backend
                </code>
              </div>
            </div>
          )}
        </div>

        {/* Skip option - shown after several attempts */}
        {checkResult === 'waiting' && showSkipOption && requiredConnected >= 1 && (
          <div className="alert-warning mt-4">
            <p className="text-theme-alert-warning-title mb-3 text-sm">
              Taking longer than expected? If the Backend API is connected, you can try to continue.
            </p>
            <button
              onClick={handleSkip}
              className="bg-theme-alert-warning-bg border-theme-alert-warning-border text-theme-alert-warning-title w-full rounded-lg border px-4 py-2 text-sm font-medium transition-all duration-300 hover:opacity-80"
            >
              Skip Wait & Continue
            </button>
          </div>
        )}

        {/* Help text */}
        <div className="mt-4 text-center">
          <p className="text-theme-text-muted text-xs">
            If services don't connect, check your Docker logs with:{' '}
            <code className="text-theme-text-muted">docker compose logs</code>
          </p>
        </div>
      </main>
    </div>
  );
};

export default OnboardingCheck;
