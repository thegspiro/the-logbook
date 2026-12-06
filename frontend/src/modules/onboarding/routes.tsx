import React from 'react';
import { Route, Navigate } from 'react-router';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { SecurityCheckPlaceholder } from './components/PlaceholderPages';

// Lazy, like every other module's pages: a first-run wizard is visited once
// per installation, and imported eagerly it was the largest part of the entry
// chunk every member downloads on every visit.
const Welcome = lazyWithRetry(() => import('./pages/Welcome'));
const OnboardingGate = lazyWithRetry(() => import('./components/OnboardingGate'));
const OnboardingCheck = lazyWithRetry(() => import('./pages/OnboardingCheck'));
const OrganizationSetup = lazyWithRetry(() => import('./pages/OrganizationSetup'));
const StationSetup = lazyWithRetry(() => import('./pages/StationSetup'));
const ApparatusSetup = lazyWithRetry(() => import('./pages/ApparatusSetup'));
const NavigationChoice = lazyWithRetry(() => import('./pages/NavigationChoice'));
const EmailPlatformChoice = lazyWithRetry(() => import('./pages/EmailPlatformChoice'));
const EmailConfiguration = lazyWithRetry(() => import('./pages/EmailConfiguration'));
const FileStorageChoice = lazyWithRetry(() => import('./pages/FileStorageChoice'));
const FileStorageConfiguration = lazyWithRetry(() => import('./pages/FileStorageConfiguration'));
const AuthenticationChoice = lazyWithRetry(() => import('./pages/AuthenticationChoice'));
const ITTeamBackupAccess = lazyWithRetry(() => import('./pages/ITTeamBackupAccess'));
const PositionSetup = lazyWithRetry(() => import('./pages/RoleSetup'));
const ModuleOverview = lazyWithRetry(() => import('./pages/ModuleOverview'));
const SystemOwnerCreation = lazyWithRetry(() => import('./pages/AdminUserCreation'));
const KeyCustody = lazyWithRetry(() => import('./pages/KeyCustody'));
const SetupComplete = lazyWithRetry(() => import('./pages/SetupComplete'));
const SetupPrerequisites = lazyWithRetry(() => import('./pages/SetupPrerequisites'));

/** Wraps a setup step so a configured installation redirects to sign-in. */
const gated = (page: React.ReactElement) => <OnboardingGate>{page}</OnboardingGate>;

/**
 * Onboarding Module Routes
 *
 * This function returns route elements for the onboarding module.
 * To disable the onboarding module, simply remove or comment out
 * the call to this function in App.tsx.
 */
export const getOnboardingRoutes = () => {
  return (
    <React.Fragment>
      {/* Welcome page - first thing users see */}
      <Route path="/" element={<Welcome />} />

      {/* Onboarding flow */}
      <Route path="/onboarding" element={<OnboardingCheck />} />

      {/* The final handoff is outside the gate: the last step of a first run
          lands here just after setup has been marked finished. */}
      <Route path="/onboarding/complete" element={<SetupComplete />} />

      {/* Every other setup step is for a department that is not set up yet. The
          gate sends a visitor to sign-in once setup is finished, instead of
          showing a form the backend would refuse to save. Each page is wrapped
          rather than nested under a layout route: modules keep their routes flat
          (App.tsx owns the nesting), which test_module_api_gating relies on. */}
      {/* Pre-flight, not a step: nothing is collected or saved here. It says
          what the flow will ask for, so nobody starts and then leaves to go
          hunting for an SMTP password. */}
      <Route path="/onboarding/prepare" element={gated(<SetupPrerequisites />)} />

      {/* Step 1 - Organization Setup. Order lives in config/steps.ts. */}
      <Route path="/onboarding/start" element={gated(<OrganizationSetup />)} />

      {/* Legacy route redirect: the old department-info step is now folded into OrganizationSetup */}
      <Route path="/onboarding/department" element={<Navigate to="/onboarding/start" replace />} />

      {/* Stations beyond headquarters */}
      <Route path="/onboarding/stations" element={gated(<StationSetup />)} />

      {/* Apparatus */}
      <Route path="/onboarding/apparatus" element={gated(<ApparatusSetup />)} />

      {/* Navigation Choice - last step; a preference, not a prerequisite */}
      <Route path="/onboarding/navigation-choice" element={gated(<NavigationChoice />)} />

      {/* Onboarding wizard - Email Platform */}
      <Route path="/onboarding/email-platform" element={gated(<EmailPlatformChoice />)} />

      {/* Onboarding wizard - Email Configuration */}
      <Route path="/onboarding/email-config" element={gated(<EmailConfiguration />)} />

      {/* Onboarding wizard - File Storage Choice */}
      <Route path="/onboarding/file-storage" element={gated(<FileStorageChoice />)} />

      {/* Onboarding wizard - File Storage Configuration */}
      <Route path="/onboarding/file-storage-config" element={gated(<FileStorageConfiguration />)} />

      {/* Onboarding wizard - Authentication Choice */}
      <Route path="/onboarding/authentication" element={gated(<AuthenticationChoice />)} />

      {/* Onboarding wizard - IT Team & Backup Access */}
      <Route path="/onboarding/it-team" element={gated(<ITTeamBackupAccess />)} />

      {/* Onboarding wizard - Position Setup */}
      <Route path="/onboarding/positions" element={gated(<PositionSetup />)} />
      {/* Legacy route redirect for roles */}
      <Route path="/onboarding/roles" element={<Navigate to="/onboarding/positions" replace />} />

      {/* Onboarding wizard - Module Overview */}
      <Route path="/onboarding/modules" element={gated(<ModuleOverview />)} />

      {/* Legacy route redirect: the per-module configuration step is gone. It
          collected manage positions into the wizard's store and submitted
          nothing; the Positions step, which now follows this one, owns that
          decision and saves it. Kept as a redirect because a restored session can still hold
          the old URL. */}
      <Route path="/onboarding/modules/:moduleId/config" element={<Navigate to="/onboarding/modules" replace />} />

      {/* Legacy route redirect */}
      <Route path="/onboarding/module-selection" element={gated(<ModuleOverview />)} />

      {/* Step 2 - System Owner Creation. Identity before the rest of setup. */}
      <Route path="/onboarding/system-owner" element={gated(<SystemOwnerCreation />)} />

      {/* Encryption key safekeeping - required; there is no skip */}
      <Route path="/onboarding/encryption-key" element={gated(<KeyCustody />)} />

      {/* Legacy route redirect for admin-user */}
      <Route path="/onboarding/admin-user" element={<Navigate to="/onboarding/system-owner" replace />} />

      {/* Security Check - Placeholder */}
      <Route path="/onboarding/security-check" element={gated(<SecurityCheckPlaceholder />)} />
    </React.Fragment>
  );
};
