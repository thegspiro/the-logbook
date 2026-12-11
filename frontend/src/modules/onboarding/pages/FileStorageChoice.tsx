import React, { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { HardDrive, Cloud, Database, FolderOpen, CheckCircle, Info, Mail } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  OnboardingHeader,
  ProgressIndicator,
  BackButton,
  ResetProgressButton,
  ErrorAlert,
  AutoSaveNotification,
} from '../components';
import { useApiRequest } from '../hooks';
import { useOnboardingStore } from '../store';
import { apiClient } from '../services/api-client';
import { ONBOARDING_CONFIG_PATHS, nextStepPath, stepPath } from '../config/steps';

interface FileStoragePlatform {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  color: string;
  features: string[];
  setupInfo: string;
  recommended?: boolean;
}

const FileStorageChoice: React.FC = () => {
  const navigate = useNavigate();

  // Zustand store
  const departmentName = useOnboardingStore((state) => state.departmentName);
  const logoPreview = useOnboardingStore((state) => state.logoData);
  const emailPlatform = useOnboardingStore((state) => state.emailPlatform);
  const fileStoragePlatform = useOnboardingStore((state) => state.fileStoragePlatform);
  const setFileStoragePlatform = useOnboardingStore((state) => state.setFileStoragePlatform);
  const lastSaved = useOnboardingStore((state) => state.lastSaved);

  // API request hook
  const { execute, isLoading: isSaving, error, canRetry, clearError } = useApiRequest();

  useEffect(() => {
    if (!departmentName) {
      void navigate('/onboarding/start');
      return;
    }

    // Pre-select file storage based on email platform (only if not already selected)
    if (!fileStoragePlatform) {
      if (emailPlatform === 'gmail') {
        setFileStoragePlatform('googledrive');
      } else if (emailPlatform === 'microsoft') {
        setFileStoragePlatform('onedrive');
      } else {
        setFileStoragePlatform('local');
      }
    }
  }, [navigate, departmentName, emailPlatform, fileStoragePlatform, setFileStoragePlatform]);

  // Google Drive Icon
  const GoogleDriveIcon = () => (
    <svg className="h-10 w-10" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg">
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
      <path
        d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z"
        fill="#ea4335"
      />
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path
        d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
        fill="#ffba00"
      />
    </svg>
  );

  // OneDrive Icon
  const OneDriveIcon = () => (
    <svg className="h-10 w-10" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
      <path
        fill="#0078d4"
        d="M30.5 15.5c-5.24 0-9.8 3.05-11.95 7.45-3.55.25-6.55 2.65-7.45 5.95C5.7 29.9 2 34.15 2 39.25c0 5.65 4.6 10.25 10.25 10.25h25.5C43.45 49.5 48 44.95 48 39.25S43.45 29 37.75 29c-.45 0-.9.05-1.35.1-.5-7.45-6.7-13.6-14.4-13.6z"
      />
      <path
        fill="#0364b8"
        d="M18.55 22.95c-.35-.8-.65-1.65-.9-2.5 3.55.25 6.55 2.65 7.45 5.95 5.4 1 9.1 5.25 9.1 10.35 0 .45-.05.9-.1 1.35 5.7-.05 10.35-4.65 10.35-10.35S43.45 17.4 37.75 17.4c-.45 0-.9.05-1.35.1-.5-7.45-6.7-13.6-14.4-13.6-5.24 0-9.8 3.05-11.95 7.45-3.55.25-6.55 2.65-7.45 5.95 4.4-1 8.15-3.65 10.95-7.35z"
      />
    </svg>
  );

  const platforms: FileStoragePlatform[] = [
    {
      id: 'googledrive',
      name: 'Google Drive',
      description: 'Store files in a Google Shared Drive',
      icon: <GoogleDriveIcon />,
      color: 'from-blue-500 to-green-500',
      features: [
        'Files belong to the department’s Shared Drive, not a person',
        'Encrypted before they leave the server',
        'Uses your Google Workspace storage',
        'Requires Google Workspace (Shared Drives)',
      ],
      setupInfo:
        "You'll need a service account key and a Shared Drive the account has been added to. New files go to the drive once the connection test in Settings > Storage passes.",
      recommended: emailPlatform === 'gmail',
    },
    {
      id: 'onedrive',
      name: 'OneDrive / SharePoint',
      description: 'Microsoft cloud storage — not connected yet',
      icon: <OneDriveIcon />,
      color: 'from-blue-600 to-blue-400',
      // Nothing reads this choice yet (docs/KNOWN_LIMITATIONS.md, "File
      // Storage — The Onboarding Platform Choice Has No Reader"). The card
      // used to sell it as working, and a department that believed it would
      // leave the server's upload folder out of its backups.
      features: [
        'Saves your app registration for when it is connected',
        'Files stay in the server’s upload folder until then',
        'Back that folder up in the meantime',
      ],
      setupInfo:
        'OneDrive / SharePoint is not connected yet. Choosing it stores the details below, but every file is kept on the server until support is added.',
      recommended: emailPlatform === 'microsoft',
    },
    {
      id: 's3',
      name: 'Amazon S3',
      description: 'AWS cloud storage',
      icon: <Database aria-hidden="true" className="text-theme-accent-orange h-10 w-10" />,
      color: 'from-orange-600 to-yellow-500',
      features: [
        'Pay-as-you-go pricing',
        'Highly scalable and reliable',
        '99.999999999% durability',
        'Advanced security and compliance',
      ],
      setupInfo:
        "You'll need an AWS account, Access Key ID, and Secret Access Key. New files go to the bucket once the connection test in Settings > Storage passes.",
    },
    {
      id: 'local',
      name: 'Local Storage',
      description: 'Store files on your server',
      icon: <HardDrive aria-hidden="true" className="text-theme-text-muted h-10 w-10" />,
      color: 'from-slate-600 to-slate-400',
      features: [
        'Complete control over your data',
        'No third-party dependencies',
        'No monthly fees',
        'Requires manual backups',
      ],
      setupInfo:
        'Files are stored in the server’s upload folder. Make sure it has enough space and is included in your backups.',
      recommended: emailPlatform === 'selfhosted' || emailPlatform === 'other',
    },
    {
      id: 'other',
      name: 'Configure Later',
      description: 'Skip for now',
      icon: <FolderOpen aria-hidden="true" className="text-theme-text-muted h-10 w-10" />,
      color: 'from-slate-700 to-slate-500',
      features: ['Set up file storage later', 'Uses local storage until then', 'Can be changed in Settings'],
      setupInfo: 'You can set up file storage later in Settings.',
    },
  ];

  const handleContinue = async () => {
    if (!fileStoragePlatform) return;

    // Credential-bearing platforms are persisted by the configuration page.
    // Saving an empty config here used to overwrite already-entered secrets
    // when a user went Back from a later step and continued again.
    if (fileStoragePlatform !== 'other') {
      void navigate(ONBOARDING_CONFIG_PATHS.fileStorage);
      return;
    }

    const { data, error: _apiError } = await execute(
      async () => {
        // "Configure later" has no configuration page, so persist that
        // explicit outcome here.
        const response = await apiClient.saveFileStorageConfig({
          platform: fileStoragePlatform,
          config: {},
        });

        if (response.error) {
          throw new Error(response.error);
        }

        return response;
      },
      {
        step: 'File Storage Choice',
        action: 'Save file storage platform',
        userContext: `Platform: ${fileStoragePlatform}`,
      }
    );

    if (data) {
      toast.success('File storage skipped. You can set it up later in Settings.');
      void navigate(nextStepPath('file_storage'));
    }
  };

  const currentYear = new Date().getFullYear();
  const previousRoute = emailPlatform === 'other' ? stepPath('email') : ONBOARDING_CONFIG_PATHS.email;

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to safe-top flex min-h-screen flex-col bg-linear-to-br">
      <OnboardingHeader
        departmentName={departmentName}
        logoPreview={logoPreview}
        icon={<Mail aria-hidden="true" className="h-6 w-6 text-white" />}
      />

      <main id="main-content" tabIndex={-1} className="flex flex-1 items-center justify-center p-4 py-8">
        <div className="w-full max-w-5xl">
          {/* Navigation Buttons */}
          <div className="mb-6 flex items-center justify-between">
            <BackButton to={previousRoute} />
            <ResetProgressButton />
          </div>

          {/* Page Header */}
          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-blue-600">
              <Cloud aria-hidden="true" className="h-8 w-8 text-white" />
            </div>
            <h2 className="text-theme-text-primary mb-3 text-4xl font-bold md:text-5xl">File Storage</h2>
            <p className="text-theme-text-secondary mb-2 text-xl">Where should department files be stored?</p>
            <p className="text-theme-text-muted text-sm">Documents, images, reports, and other files</p>
          </div>

          {/* Smart Recommendation Notice */}
          {emailPlatform && (emailPlatform === 'gmail' || emailPlatform === 'microsoft') && (
            <div className="alert-success mx-auto mb-6 max-w-3xl">
              <div className="flex items-start space-x-3">
                <CheckCircle aria-hidden="true" className="text-theme-alert-success-icon mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="text-theme-alert-success-title mb-1 text-sm font-medium">Recommended for you</p>
                  <p className="text-theme-alert-success-text text-sm">
                    You chose {emailPlatform === 'gmail' ? 'Gmail' : 'Microsoft 365'} for email, so{' '}
                    {emailPlatform === 'gmail' ? 'Google Drive' : 'OneDrive'} is recommended.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Platform Cards */}
          <div className="mb-8 grid gap-4 md:grid-cols-2">
            {platforms.map((platform) => (
              <button
                key={platform.id}
                onClick={() => setFileStoragePlatform(platform.id)}
                disabled={isSaving}
                className={`bg-theme-surface relative rounded-lg border-2 p-6 text-left backdrop-blur-xs transition-all duration-300 hover:scale-105 ${
                  fileStoragePlatform === platform.id
                    ? 'border-theme-accent-red shadow-lg'
                    : 'border-theme-surface-border hover:border-theme-surface-hover'
                }`}
                aria-pressed={fileStoragePlatform === platform.id}
              >
                {/* Recommended Badge */}
                {platform.recommended && (
                  <div className="absolute top-4 right-4">
                    <span className="inline-flex items-center rounded-full bg-green-700 px-3 py-1 text-xs font-semibold text-white">
                      <CheckCircle aria-hidden="true" className="mr-1 h-3 w-3" />
                      Recommended
                    </span>
                  </div>
                )}

                {/* Selected Indicator */}
                {fileStoragePlatform === platform.id && (
                  <div className="absolute top-4 left-4">
                    <CheckCircle aria-hidden="true" className="text-theme-accent-red h-6 w-6" />
                  </div>
                )}

                <div
                  className={`flex items-start space-x-4 ${fileStoragePlatform === platform.id ? 'mt-8' : platform.recommended ? 'mt-8' : ''}`}
                >
                  {/* Icon */}
                  <div
                    className={`h-16 w-16 shrink-0 rounded-lg bg-linear-to-br ${platform.color} flex items-center justify-center`}
                  >
                    {platform.icon}
                  </div>

                  {/* Content */}
                  <div className="min-w-0 flex-1">
                    <h3 className="text-theme-text-primary mb-1 text-xl font-bold">{platform.name}</h3>
                    <p className="text-theme-text-muted mb-3 text-sm">{platform.description}</p>

                    {/* Features */}
                    <ul className="mb-3 space-y-1">
                      {platform.features.map((feature, index) => (
                        <li key={index} className="text-theme-text-secondary flex items-start text-sm">
                          <CheckCircle
                            aria-hidden="true"
                            className="text-theme-accent-green mt-0.5 mr-2 h-4 w-4 shrink-0"
                          />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Setup Info */}
                    <div className="bg-theme-alert-info-bg border-theme-alert-info-border rounded-sm border px-3 py-2">
                      <p className="text-theme-alert-info-text flex items-start text-xs">
                        <Info aria-hidden="true" className="mt-0.5 mr-1 h-3 w-3 shrink-0" />
                        <span>{platform.setupInfo}</span>
                      </p>
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Error Alert */}
          {error && (
            <div className="mx-auto mb-6 max-w-md">
              <ErrorAlert message={error} canRetry={canRetry} onRetry={handleContinue} onDismiss={clearError} />
            </div>
          )}

          {/* Continue Button */}
          <div className="mx-auto max-w-md">
            <button
              onClick={() => {
                void handleContinue();
              }}
              disabled={!fileStoragePlatform || isSaving}
              className={`w-full rounded-lg px-8 py-4 text-lg font-semibold transition-all duration-300 ${
                fileStoragePlatform && !isSaving
                  ? 'transform bg-linear-to-r from-red-700 to-orange-700 text-white shadow-lg hover:scale-105 hover:from-red-800 hover:to-orange-800 hover:shadow-xl'
                  : 'bg-theme-surface text-theme-text-muted cursor-not-allowed'
              }`}
              aria-label="Continue to next step"
            >
              {isSaving ? 'Saving...' : 'Continue'}
            </button>
          </div>

          {/* Progress Indicator */}
          <ProgressIndicator step="file_storage" className="border-theme-nav-border mt-6 border-t pt-6" />

          {/* Auto-Save Notification */}
          <AutoSaveNotification showTimestamp lastSaved={lastSaved} className="mt-4" />
        </div>
      </main>

      {/* Footer */}
      <footer className="bg-theme-nav-bg border-theme-nav-border border-t px-6 py-4 backdrop-blur-xs">
        <div className="mx-auto max-w-7xl text-center">
          <p className="text-theme-text-secondary text-sm">
            © {currentYear} {departmentName}. All rights reserved.
          </p>
          <p className="text-theme-text-muted mt-1 text-xs">Powered by The Logbook</p>
        </div>
      </footer>
    </div>
  );
};

export default FileStorageChoice;
