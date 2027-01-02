/**
 * Testing checklist registry
 *
 * Every route the application declares, grouped the way a tester walks the
 * app, together with the gate the route actually enforces. It backs
 * `/testing`, the in-app companion to TESTING_CHECKLIST.md: the document says
 * what to try on a screen, this says which screens exist and who is supposed
 * to be able to open them.
 *
 * The gates here are copied from the `<ProtectedRoute>` wrappers in each
 * module's `routes.tsx`, so they can drift from the routes they describe —
 * and a checklist that reports the wrong gate is worse than none, because a
 * tester will conclude the gate is broken rather than the list. That is what
 * `testingRegistry.test.ts` is for: it walks the same sources and fails when
 * a route is added, removed, or re-gated without this file following.
 *
 * Shared gate constants are imported rather than copied for the same reason.
 */

import { FACILITY_ENTRY_PERMISSIONS } from '../facilities/routes';
import { APPARATUS_ENTRY_PERMISSIONS } from '../apparatus/routes';
import { INTEGRATIONS_ENTRY_PERMISSIONS } from '../integrations/routes';
import { MEDICAL_VIEW_PERMISSIONS } from '../medical-supplies/routes';
import { LEGAL_DOCUMENTS_PERMISSIONS } from '../governance/routes';
import { VIEW_OTHER_MEMBER_ID_CARD_PERMISSIONS } from '../../utils/memberIdCardAccess';
import {
  MEMBERS_SETTINGS_ANY_PERMISSION,
  MEMBERS_SETTINGS_EVOC_GATE,
  MEMBERS_SETTINGS_HOURS_BOARD_GATE,
  MEMBERS_SETTINGS_IDS_GATE,
  MEMBERS_SETTINGS_RANKS_GATE,
  MEMBERS_SETTINGS_TIERS_GATE,
  MEMBERS_SETTINGS_DEPARTURE_GATE,
  MEMBERS_SETTINGS_CLEARANCE_GATE,
  MEMBERS_SETTINGS_LEAVE_GATE,
  MEMBERS_SETTINGS_SUSPENSION_GATE,
  MEMBERS_SETTINGS_VISIBILITY_GATE,
} from '../membership/routes';

/** The finance request routes' gates — see modules/finance/routes.tsx. */
const FINANCE_REQUEST_READ_GATE = ['finance.request', 'finance.view', 'finance.manage'];
const FINANCE_REQUEST_WRITE_GATE = ['finance.request', 'finance.manage'];
// A request's detail is also read by its approvers (the approvals queue and
// the cover approvals link them to it).
const FINANCE_APPROVER_READ_GATE = [...FINANCE_REQUEST_READ_GATE, 'finance.approve'];

export interface TestPageEntry {
  /** Route pattern exactly as declared in App.tsx or a module's routes.tsx. */
  path: string;
  label: string;
  /** What this screen is for, when the label alone does not say it. */
  note?: string;
  /** `requiredPermission` on the route. */
  permission?: string;
  /** `requiredAnyPermission` on the route — any one of these opens it. */
  anyPermission?: readonly string[];
  additionalAnyPermission?: readonly string[];
  /** `requiredRole` on the route. */
  role?: string;
  /** `requiredModule` — the organization must have this module switched on. */
  module?: string;
  /** Set when the route only redirects; there is no screen of its own. */
  redirectsTo?: string;
  /** Renders outside AppLayout and needs no session. */
  isPublic?: true;
}

export interface TestGroupEntry {
  id: string;
  label: string;
  description: string;
  /** The matching section of TESTING_CHECKLIST.md, for the manual steps. */
  checklistSection?: string;
  pages: readonly TestPageEntry[];
}

export const TESTING_GROUPS: readonly TestGroupEntry[] = [
  {
    id: 'core',
    label: 'Core',
    description: 'The screens every signed-in member lands on, whatever their department has enabled.',
    checklistSection: '15. Dashboard & Reports',
    pages: [
      { path: '/dashboard', label: 'Dashboard', note: 'Landing page after sign-in — widgets, quick actions, alerts' },
      {
        path: '/testing',
        label: 'Testing Home',
        note: 'This page — listed so the list is complete',
        module: 'testing',
      },
      {
        path: '/testing/report/print',
        label: 'Testing report (print)',
        note: 'The run as a printable report — opens the print dialog',
        module: 'testing',
      },
      { path: '/learning', label: 'Learning Center' },
      { path: '/learning/:pathId', label: 'Learning Path' },
      { path: '/account', label: 'My Account', note: 'Profile, password change, MFA, notification preferences' },
      { path: '/settings/account', label: 'Account settings (legacy URL)', redirectsTo: '/account' },
      { path: '/governance/org-chart', label: 'Org Chart' },
      { path: '/governance/legal', label: 'Legal Documents', anyPermission: LEGAL_DOCUMENTS_PERMISSIONS },
      { path: '/action-items', label: 'Action Items', module: 'minutes' },
      { path: '/documents', label: 'Documents', note: 'Folder tree, upload, permissions on a folder' },
    ],
  },
  {
    id: 'auth',
    label: 'Sign-in & account recovery',
    description:
      'Sign out first — these render without a session and are where lockout, MFA and reset links are proved.',
    checklistSection: '1. Authentication & Session Management',
    pages: [
      { path: '/login', label: 'Login', isPublic: true },
      {
        path: '/auth/callback',
        label: 'OAuth callback',
        note: 'Landing page for the Google/Microsoft redirect',
        isPublic: true,
      },
      { path: '/forgot-password', label: 'Forgot Password', isPublic: true },
      { path: '/reset-password', label: 'Reset Password', note: 'Needs a ?token= from a reset email', isPublic: true },
    ],
  },
  {
    id: 'public',
    label: 'Public pages (no sign-in)',
    description:
      'Open these in a private window. They render outside the app shell, so a session must not be needed — and they must not paint white-on-white (see APPLICATION_PAGES.md).',
    checklistSection: '18. Public/Unauthenticated Routes',
    pages: [
      { path: '/', label: 'Welcome / landing', isPublic: true },
      { path: '/privacy', label: 'Privacy Policy', isPublic: true },
      { path: '/terms', label: 'Terms of Service', isPublic: true },
      {
        path: '/public/minutes',
        label: 'Public minutes',
        note: 'Only after the department turns public posting on',
        isPublic: true,
      },
      { path: '/public/minutes/:copyId', label: 'Public minutes (one set)', isPublic: true },
      { path: '/f/:slug', label: 'Public form submission', isPublic: true },
      {
        path: '/embed/f/:slug',
        label: 'Public form (embedded)',
        note: "Framed by the department's own website; open it directly to check the compact layout",
        isPublic: true,
      },
      {
        path: '/embed/history/:token',
        label: 'History widget (embedded)',
        note: 'The “Today in history” widget; reached by the secret link made under History settings → Public website',
        isPublic: true,
      },
      { path: '/ballot', label: 'Ballot voting', note: 'Token-based; reached from a ballot email', isPublic: true },
      { path: '/application-status/:token', label: 'Application status', isPublic: true },
      {
        path: '/physicals/:token',
        label: 'Physicals page (applicant)',
        note: "Token-based; reached from an applicant's screening-scheduled email",
        isPublic: true,
      },
      {
        path: '/application-form/:token',
        label: 'Applicant follow-up form',
        note: 'Token-based; reached from a Follow-up Form stage email',
        isPublic: true,
      },
      { path: '/event-request/status/:token', label: 'Event request status', isPublic: true },
      {
        path: '/shift-evaluation/:token',
        label: 'Preceptor shift evaluation',
        note: 'Token-based; reached from a preceptor link QR code or email',
        isPublic: true,
      },
      {
        path: '/display/:code',
        label: 'Location kiosk display',
        note: 'Room QR display for a wall tablet',
        isPublic: true,
      },
      {
        path: '/display/:code/events/:eventId/guest',
        label: 'Guest check-in',
        note: 'Only works when the event allows guests and is held in that room',
        isPublic: true,
      },
      {
        path: '/event-guest/:token',
        label: 'Guest check-in (event QR code)',
        note: "Reached from an event's own guest QR code; only works while the event allows guests",
        isPublic: true,
      },
      {
        path: '/finance/approvals/:token',
        label: 'External approver page',
        note: 'Token-authenticated, for a non-member approver',
        isPublic: true,
      },
    ],
  },
  {
    id: 'onboarding',
    label: 'Onboarding',
    description:
      'First-run setup. Completed setup cannot be replayed, so test this on a fresh database — an installed department will bounce you out.',
    checklistSection: '16. Organization & Settings',
    pages: [
      { path: '/onboarding', label: 'Onboarding entry / status check', isPublic: true },
      { path: '/onboarding/prepare', label: 'Setup prerequisites', isPublic: true },
      { path: '/onboarding/start', label: 'Organization setup', isPublic: true },
      {
        path: '/onboarding/department',
        label: 'Department setup (legacy URL)',
        redirectsTo: '/onboarding/start',
        isPublic: true,
      },
      { path: '/onboarding/navigation-choice', label: 'Navigation choice', isPublic: true },
      { path: '/onboarding/email-platform', label: 'Email platform', isPublic: true },
      { path: '/onboarding/email-config', label: 'Email configuration', isPublic: true },
      { path: '/onboarding/file-storage', label: 'File storage', isPublic: true },
      { path: '/onboarding/file-storage-config', label: 'File storage configuration', isPublic: true },
      { path: '/onboarding/authentication', label: 'Authentication choice', isPublic: true },
      { path: '/onboarding/it-team', label: 'IT team & backup access', isPublic: true },
      { path: '/onboarding/positions', label: 'Position setup', isPublic: true },
      {
        path: '/onboarding/roles',
        label: 'Role setup (legacy URL)',
        redirectsTo: '/onboarding/positions',
        isPublic: true,
      },
      { path: '/onboarding/stations', label: 'Station setup', isPublic: true },
      { path: '/onboarding/apparatus', label: 'Apparatus setup', isPublic: true },
      { path: '/onboarding/modules', label: 'Module selection', isPublic: true },
      {
        path: '/onboarding/modules/:moduleId/config',
        label: 'Module configuration (removed)',
        note: 'The per-module permission step was removed; positions own that decision',
        redirectsTo: '/onboarding/modules',
        isPublic: true,
      },
      {
        path: '/onboarding/module-selection',
        label: 'Module selection (alias URL)',
        note: 'Same page, URL stays as typed',
        isPublic: true,
      },
      { path: '/onboarding/system-owner', label: 'System owner creation', isPublic: true },
      { path: '/onboarding/encryption-key', label: 'Encryption key safekeeping', isPublic: true },
      {
        path: '/onboarding/admin-user',
        label: 'Admin user (legacy URL)',
        redirectsTo: '/onboarding/system-owner',
        isPublic: true,
      },
      { path: '/onboarding/security-check', label: 'Security check', isPublic: true },
      { path: '/onboarding/complete', label: 'Setup complete', isPublic: true },
    ],
  },
  {
    id: 'members',
    label: 'Members',
    description: 'The roster, member profiles and the administration hub behind them.',
    checklistSection: '2. Member Management',
    pages: [
      { path: '/members', label: 'Member directory' },
      { path: '/members/:userId', label: 'Member profile' },
      { path: '/members/:userId/training', label: 'Member training history', module: 'training' },
      { path: '/members/my-crew', label: 'My crew' },
      { path: '/members/leave-requests', label: 'Leave requests' },
      { path: '/members/hours-board', label: 'Hours board' },
      { path: '/members/:userId/id-card', label: 'Member ID card' },
      {
        path: '/members/print-labels',
        label: 'Print member labels',
        anyPermission: VIEW_OTHER_MEMBER_ID_CARD_PERMISSIONS,
      },
      {
        path: '/members/print-id-cards',
        label: 'Print member ID cards',
        anyPermission: VIEW_OTHER_MEMBER_ID_CARD_PERMISSIONS,
      },
      { path: '/members/scan', label: 'Scan a member ID', anyPermission: ['users.view', 'members.manage'] },
      { path: '/members/check-in-station', label: 'Check-in station', permission: 'members.check_in' },
      { path: '/members/admin', label: 'Members administration hub', permission: 'members.manage' },
      { path: '/members/admin/edit/:userId', label: 'Edit member (admin)', permission: 'members.manage' },
      { path: '/members/admin/history/:userId', label: 'Member audit history', permission: 'members.manage' },
      { path: '/members/admin/waivers', label: 'Waiver management', permission: 'members.manage' },
      { path: '/members/admin/clearance', label: 'Clearance to Staff', permission: 'members.confirm_clearance' },
      { path: '/members/admin/reporting-lines', label: 'Reporting lines', permission: 'members.manage' },
      { path: '/members/admin/advancements', label: 'Tier confirmations', permission: 'members.manage' },
      { path: '/members/admin/id-cards', label: 'Member ID cards', permission: 'members.manage_id_cards' },
      {
        path: '/members/admin/settings',
        label: 'Members settings — ?tab= redirect',
        anyPermission: MEMBERS_SETTINGS_ANY_PERMISSION,
      },
      {
        path: '/members/admin/settings/visibility',
        label: 'Members settings — contact visibility',
        anyPermission: MEMBERS_SETTINGS_VISIBILITY_GATE,
      },
      {
        path: '/members/admin/settings/ids',
        label: 'Members settings — membership IDs',
        anyPermission: MEMBERS_SETTINGS_IDS_GATE,
      },
      {
        path: '/members/admin/settings/ranks',
        label: 'Members settings — operational ranks',
        anyPermission: MEMBERS_SETTINGS_RANKS_GATE,
      },
      {
        path: '/members/admin/settings/tiers',
        label: 'Members settings — membership tiers',
        anyPermission: MEMBERS_SETTINGS_TIERS_GATE,
      },
      {
        path: '/members/admin/settings/leave',
        label: 'Members settings — leave of absence',
        anyPermission: MEMBERS_SETTINGS_LEAVE_GATE,
      },
      {
        path: '/members/admin/settings/clearance',
        label: 'Members settings — clearance to staff',
        anyPermission: MEMBERS_SETTINGS_CLEARANCE_GATE,
      },
      {
        path: '/members/admin/settings/suspension',
        label: 'Members settings — suspension',
        anyPermission: MEMBERS_SETTINGS_SUSPENSION_GATE,
      },
      {
        path: '/members/admin/settings/leaving',
        label: 'Members settings — leaving members',
        anyPermission: MEMBERS_SETTINGS_DEPARTURE_GATE,
      },
      {
        path: '/members/admin/settings/hours-board',
        label: 'Members settings — hours board',
        anyPermission: MEMBERS_SETTINGS_HOURS_BOARD_GATE,
      },
      {
        path: '/members/admin/settings/evoc',
        label: 'Members settings — EVOC levels',
        anyPermission: MEMBERS_SETTINGS_EVOC_GATE,
      },
      { path: '/admin/members', label: 'Members admin (legacy URL)', redirectsTo: '/members/admin' },
      { path: '/members/add', label: 'Add member', permission: 'users.create' },
      { path: '/members/import', label: 'Import members (legacy URL)', redirectsTo: '/members/admin?tab=import' },
    ],
  },
  {
    id: 'prospective-members',
    label: 'Membership pipeline',
    description: 'Applicants from enquiry through interview to member.',
    checklistSection: '17. Membership Pipeline (Prospective Members)',
    pages: [
      {
        path: '/prospective-members',
        label: 'Prospective members',
        permission: 'prospective_members.manage',
        module: 'prospective_members',
      },
      {
        path: '/prospective-members/settings',
        label: 'Pipeline settings',
        permission: 'prospective_members.manage',
        module: 'prospective_members',
      },
      {
        path: '/prospective-members/:applicantId/interview',
        label: 'Interview',
        module: 'prospective_members',
        note: 'A manager, or anyone assigned to the applicant; the server admits per applicant',
      },
      {
        path: '/prospective-members/my-applicants',
        label: 'My applicants',
        module: 'prospective_members',
        note: 'Applicants the member is assigned to as case manager or interviewer',
      },
      {
        path: '/prospective-members/sign-offs',
        label: 'Sign-offs',
        module: 'prospective_members',
        note: 'Officers a Multi-Signer Approval stage names approve applicants here',
      },
      {
        path: '/prospective-members/print-labels',
        label: 'Print prospect labels',
        permission: 'prospective_members.view_all',
        module: 'prospective_members',
      },
    ],
  },
  {
    id: 'events',
    label: 'Events',
    description: 'Event listing, RSVPs, QR check-in and the events admin hub.',
    checklistSection: '4. Events Module',
    pages: [
      { path: '/events', label: 'Events' },
      { path: '/events/:id', label: 'Event detail', note: 'RSVP, attendance, roster' },
      { path: '/events/:id/qr-code', label: 'Event QR code' },
      { path: '/events/:id/check-in', label: 'Event self check-in' },
      { path: '/events/admin', label: 'Events administration hub', permission: 'events.manage' },
      {
        path: '/events/admin/requests/:requestId',
        label: 'Outreach request',
        permission: 'events.manage',
        note: 'One request from the Requests board, on its own page',
      },
      {
        path: '/events/admin/community/print',
        label: 'Outreach Impact summary (print)',
        note: 'The outreach report as a printable summary — opens the print dialog',
        permission: 'events.manage',
      },
      { path: '/events/templates', label: 'Event templates', permission: 'events.manage' },
      { path: '/events/attendance-requests', label: 'Attendance requests across events' },
      {
        path: '/events/crr-activities',
        label: 'CRR activities',
        note: 'The community risk reduction log; resident details only with crr.view_contact',
        anyPermission: ['crr.record', 'events.manage'],
      },
      {
        path: '/events/youth-firesetter',
        label: 'Youth firesetter cases',
        note: "Juvenile firesetter intervention; children's details, every view audited",
        permission: 'youth_firesetter.manage',
      },
      { path: '/events/:id/edit', label: 'Edit event', anyPermission: ['events.manage', 'training.manage'] },
      { path: '/events/:id/monitoring', label: 'Check-in monitoring', permission: 'events.manage' },
      { path: '/events/analytics', label: 'Attendance trends', permission: 'analytics.view' },
      { path: '/events/:id/analytics', label: 'Event analytics', permission: 'analytics.view' },
      { path: '/events/new', label: 'New event (legacy URL)', redirectsTo: '/events/admin?tab=create' },
    ],
  },
  {
    id: 'training',
    label: 'Training',
    description: 'Member training, programs, cohorts, skills testing and the printable records.',
    checklistSection: '5. Training Module',
    pages: [
      { path: '/training', label: 'Training home', module: 'training' },
      { path: '/training/my-training', label: 'My training', module: 'training' },
      { path: '/training/submit', label: 'Submit training', module: 'training' },
      { path: '/training/record-crew', label: 'Record crew training', module: 'training' },
      { path: '/training/courses', label: 'Course library', module: 'training' },
      { path: '/training/programs', label: 'Training programs', module: 'training' },
      { path: '/training/programs/:programId', label: 'Program detail', module: 'training' },
      { path: '/training/my-progress/:enrollmentId', label: 'My program progress', module: 'training' },
      { path: '/training/my-skill-tests/:testId', label: 'My skill test result', module: 'training' },
      {
        path: '/training/approve/:token',
        label: 'Training approval',
        permission: 'training.manage',
        module: 'training',
      },
      { path: '/training/admin', label: 'Training administration', permission: 'training.manage', module: 'training' },
      {
        path: '/attendance-waivers',
        label: 'Attendance waiver requests',
        module: 'training',
        note: 'Only requests the viewer may decide or has decided',
      },
      {
        path: '/attendance-waivers/:id',
        label: 'Attendance waiver decision',
        module: 'training',
        note: 'Opened from the approver email; ?action=approve|deny pre-selects only',
      },
      { path: '/training/cohorts', label: 'Cohorts', permission: 'training.manage', module: 'training' },
      { path: '/training/cohorts/:cohortId', label: 'Cohort detail', module: 'training' },
      { path: '/training/log-shift', label: 'Manual shift report', permission: 'training.manage', module: 'training' },
      {
        path: '/training/compliance-config',
        label: 'Compliance settings',
        permission: 'compliance.manage',
        module: 'training',
      },
      {
        path: '/training/member-visibility',
        label: 'Training visibility',
        anyPermission: ['training.configure', 'training.manage'],
        module: 'training',
        note: 'Sends a training.manage holder to Training Administration → Settings & Data → Member Visibility',
      },
      { path: '/training/skills-testing', label: 'Skills testing', module: 'training' },
      { path: '/training/skills-testing/test/new', label: 'Start a skill test', module: 'training' },
      { path: '/training/skills-testing/test/:testId', label: 'Skill test', module: 'training' },
      { path: '/training/skills-testing/test/:testId/active', label: 'Active skill test', module: 'training' },
      { path: '/training/knowledge-tests', label: 'Knowledge tests', module: 'training' },
      { path: '/training/knowledge-tests/attempts/:attemptId', label: 'Knowledge test attempt', module: 'training' },
      {
        path: '/training/skills-testing/templates/new',
        label: 'New skill template',
        permission: 'training.manage',
        module: 'training',
      },
      {
        path: '/training/skills-testing/templates/:id',
        label: 'Skill template',
        permission: 'training.manage',
        module: 'training',
      },
      {
        path: '/training/skills-testing/templates/:id/edit',
        label: 'Edit skill template',
        permission: 'training.manage',
        module: 'training',
      },
      { path: '/training/print/member', label: 'Print member training', module: 'training' },
      { path: '/training/print/program', label: 'Print program', module: 'training' },
      {
        path: '/training/print/compliance',
        label: 'Print compliance',
        permission: 'training.manage',
        module: 'training',
      },
      { path: '/training/skills-testing/print/template', label: 'Print skill sheet', module: 'training' },
      { path: '/training/skills-testing/print/scorecard', label: 'Print skill scorecard', module: 'training' },
      {
        path: '/training/officer',
        label: 'Officer dashboard (legacy URL)',
        redirectsTo: '/training/admin?page=dashboard&tab=overview',
      },
      {
        path: '/training/submissions',
        label: 'Submissions (legacy URL)',
        redirectsTo: '/training/admin?page=records&tab=submissions',
      },
      {
        path: '/training/requirements',
        label: 'Requirements (legacy URL)',
        redirectsTo: '/training/admin?page=setup&tab=requirements',
      },
      {
        path: '/training/sessions/new',
        label: 'New session (legacy URL)',
        redirectsTo: '/training/admin?page=records&tab=sessions',
      },
      {
        path: '/training/programs/new',
        label: 'New program (legacy URL)',
        redirectsTo: '/training/admin?page=curriculum&tab=pipelines&view=new',
      },
      {
        path: '/training/shift-reports',
        label: 'Shift reports (legacy URL)',
        redirectsTo: '/training/admin?page=records&tab=shift-reports',
      },
      {
        path: '/training/integrations',
        label: 'Integrations (legacy URL)',
        redirectsTo: '/training/admin?page=setup&tab=integrations',
      },
    ],
  },
  {
    id: 'scheduling',
    label: 'Scheduling',
    description: 'Shifts, platoons and seat qualifications.',
    checklistSection: '7. Scheduling Module',
    pages: [
      { path: '/scheduling', label: 'Schedule', module: 'scheduling' },
      { path: '/scheduling/checkin', label: 'Shift check-in', module: 'scheduling' },
      { path: '/scheduling/checkin/print', label: 'Print shift check-in', module: 'scheduling' },
      { path: '/scheduling/shift-reports/print', label: 'Print shift report', module: 'scheduling' },
      {
        path: '/scheduling/shift-reports/:shiftId/evaluations/:memberId/:scopeKey',
        label: 'Shift evaluation',
        module: 'scheduling',
      },
      {
        path: '/scheduling/outside-shifts/:entryId/evaluations/:scopeKey',
        label: 'Outside shift evaluation',
        module: 'scheduling',
      },
      { path: '/scheduling/shift-evaluations/print', label: 'Print shift evaluation', module: 'scheduling' },
      {
        path: '/scheduling/admin',
        label: 'Scheduling administration',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/planning',
        label: 'Shift planning — staffing gaps',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/planning/templates',
        label: 'Shift templates',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/planning/patterns',
        label: 'Shift patterns',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/closeout',
        label: 'Shift close-out queue',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/history-import',
        label: 'Shift history import',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/history-import/:importId',
        label: 'Shift history import — review',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/signup-reviews',
        label: 'Imported sign-ups',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      { path: '/scheduling/admin/platoons', label: 'Platoons', permission: 'scheduling.manage', module: 'scheduling' },
      {
        path: '/scheduling/admin/reports',
        label: 'Scheduling reports',
        permission: 'scheduling.report',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/positions',
        label: 'Position roster / qualifications',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings',
        label: 'Scheduling settings — ?tab= redirect',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/general',
        label: 'Scheduling settings — General',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/apparatus',
        label: 'Scheduling settings — Apparatus',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/platoons',
        label: 'Scheduling settings — Platoons',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/eligibility',
        label: 'Scheduling settings — Eligibility',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/notifications',
        label: 'Scheduling settings — Notifications',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/shift-reports',
        label: 'Scheduling settings — Shift reports',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
      {
        path: '/scheduling/admin/settings/outside-apparatus',
        label: 'Scheduling settings — Outside apparatus',
        permission: 'scheduling.manage',
        module: 'scheduling',
      },
    ],
  },
  {
    id: 'inventory',
    label: 'Gear & inventory',
    description: 'Member-issued gear, the catalogue and every administration screen behind it.',
    checklistSection: '6. Inventory Module',
    pages: [
      { path: '/inventory/my-equipment', label: 'My equipment', module: 'inventory' },
      {
        path: '/inventory/checklists/my',
        label: 'My equipment checklists',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists',
        label: 'Equipment checklists admin',
        permission: 'inventory.check_manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/nfc',
        label: 'NFC tag settings',
        // Written through the organization settings endpoint, like the
        // checklist settings below.
        anyPermission: ['settings.manage', 'organization.update_settings'],
        module: 'inventory',
      },
      {
        path: '/inventory/put-away',
        label: 'Put away by NFC',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/shelf-audit',
        label: 'Shelf audit by NFC',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/nfc/enroll',
        label: 'Tag items in bulk',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/nfc/tags',
        label: 'NFC tag register',
        anyPermission: ['inventory.manage', 'inventory.check_manage'],
        module: 'inventory',
      },
      {
        path: '/inventory/kiosk',
        label: 'Self-service checkout kiosk',
        permission: 'inventory.kiosk',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/not-seen',
        label: 'Items not seen report',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/tag/:code',
        label: 'NFC tag link (resolves to the item)',
        permission: 'inventory.view',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists/settings',
        label: 'Checklist settings',
        // The department-settings grant, not the checklist one: these values
        // are stored in org.settings and written through the organization
        // settings endpoint.
        anyPermission: ['settings.manage', 'organization.update_settings'],
        module: 'inventory',
      },
      {
        path: '/inventory/checklists',
        label: 'Fleet board',
        permission: 'inventory.check_view',
        module: 'inventory',
      },
      {
        path: '/inventory/checklists/apparatus/:apparatusId',
        label: 'Apparatus check detail',
        permission: 'inventory.check_view',
        module: 'inventory',
      },
      {
        path: '/inventory/checklists/log',
        label: 'Check log',
        anyPermission: ['inventory.check_submit', 'inventory.check_view', 'scheduling.manage'],
        module: 'inventory',
      },
      {
        path: '/inventory/checklists/apparatus-inventory',
        label: 'Apparatus inventory',
        anyPermission: ['inventory.check_submit', 'inventory.check_view', 'inventory.view'],
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists/supply',
        label: 'Expiring supplies',
        anyPermission: ['inventory.check_view', 'inventory.manage'],
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists/catalog-links',
        label: 'Checklist catalog links',
        permission: 'inventory.check_manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists/templates/new',
        label: 'New equipment check template',
        permission: 'inventory.check_manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists/templates/:templateId',
        label: 'Equipment check template',
        permission: 'inventory.check_manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/checklists/reports',
        label: 'Equipment check reports',
        permission: 'inventory.check_view',
        module: 'inventory',
      },
      { path: '/inventory/items/:id', label: 'Item detail', module: 'inventory' },
      { path: '/inventory', label: 'Gear catalogue', permission: 'inventory.manage', module: 'inventory' },
      { path: '/inventory/items', label: 'Items', permission: 'inventory.manage', module: 'inventory' },
      {
        path: '/inventory/admin',
        label: 'Inventory administration hub',
        anyPermission: ['inventory.manage', 'inventory.check_manage', 'storefront.manage'],
        module: 'inventory',
      },
      {
        path: '/inventory/admin/quartermaster',
        label: 'Quartermaster desk',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      { path: '/inventory/admin/setup', label: 'Inventory setup', permission: 'inventory.manage', module: 'inventory' },
      { path: '/inventory/admin/items', label: 'Admin — items', permission: 'inventory.manage', module: 'inventory' },
      {
        path: '/inventory/admin/pool',
        label: 'Admin — pool items',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/categories',
        label: 'Admin — categories',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/maintenance',
        label: 'Admin — maintenance',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/members',
        label: 'Admin — member gear',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/charges',
        label: 'Admin — charges',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/returns',
        label: 'Admin — return requests',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/requests',
        label: 'Admin — equipment requests',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/clearances/:clearanceId',
        label: 'Admin — departure clearance',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/write-offs',
        label: 'Admin — write-offs',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/reorder',
        label: 'Admin — reorder requests',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/kits',
        label: 'Admin — equipment kits',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/variant-groups',
        label: 'Admin — variant groups',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/allowances',
        label: 'Admin — allowances',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/vendors',
        label: 'Admin — vendors',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      {
        path: '/inventory/admin/impact-planner',
        label: 'Admin — impact planner',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      { path: '/inventory/checkouts', label: 'Checkouts', permission: 'inventory.manage', module: 'inventory' },
      { path: '/inventory/storage-areas', label: 'Storage areas', permission: 'inventory.manage', module: 'inventory' },
      {
        path: '/inventory/storage-areas/print-labels',
        label: 'Print storage area labels',
        permission: 'inventory.manage',
        module: 'inventory',
      },
      { path: '/inventory/import', label: 'Import inventory', permission: 'inventory.manage', module: 'inventory' },
      {
        path: '/inventory/print-labels',
        label: 'Print barcode labels',
        permission: 'inventory.manage',
        module: 'inventory',
      },
    ],
  },
  {
    id: 'medical',
    label: 'Medical supplies & screening',
    description: 'The medical stock room and the HIPAA-sensitive screening records.',
    checklistSection: '6. Inventory Module',
    pages: [
      {
        path: '/medical-supplies',
        label: 'Medical supplies',
        anyPermission: MEDICAL_VIEW_PERMISSIONS,
        module: 'medical_supplies',
      },
      {
        path: '/medical-supplies/categories',
        label: 'Medical categories',
        anyPermission: MEDICAL_VIEW_PERMISSIONS,
        module: 'medical_supplies',
      },
      {
        path: '/medical-screening',
        label: 'Medical screening',
        permission: 'medical_screening.view',
        module: 'medical_screening',
      },
      {
        path: '/medical-screening/first-annuals',
        label: 'First annual approvals',
        permission: 'medical_screening.approve_gap',
        module: 'medical_screening',
      },
      {
        path: '/medical-screening/info',
        label: 'Physicals information',
        module: 'medical_screening',
      },
    ],
  },
  {
    id: 'apparatus',
    label: 'Apparatus & fleet',
    description: 'The apparatus record itself — the shift-side checks live under Scheduling.',
    checklistSection: '13. Apparatus / Fleet Module',
    pages: [
      {
        path: '/apparatus',
        label: 'Apparatus list',
        anyPermission: ['apparatus.view', 'apparatus.manage'],
        module: 'apparatus',
      },
      {
        path: '/apparatus/:id',
        label: 'Apparatus detail',
        anyPermission: ['apparatus.view', 'apparatus.manage'],
        module: 'apparatus',
      },
      {
        path: '/apparatus/new',
        label: 'New apparatus',
        anyPermission: ['apparatus.create', 'apparatus.manage'],
        module: 'apparatus',
      },
      {
        path: '/apparatus/:id/edit',
        label: 'Edit apparatus',
        anyPermission: APPARATUS_ENTRY_PERMISSIONS,
        additionalAnyPermission: ['apparatus.edit', 'apparatus.manage'],
        module: 'apparatus',
      },
      {
        path: '/apparatus/print-labels',
        label: 'Print apparatus labels',
        anyPermission: ['apparatus.view', 'apparatus.manage'],
        module: 'apparatus',
      },
      {
        path: '/apparatus-basic',
        label: 'Basic apparatus',
        note: 'Simple apparatus list for departments not running the full module',
      },
    ],
  },
  {
    id: 'facilities',
    label: 'Facilities & locations',
    description: 'Stations, rooms, inspections and the QR codes that address them.',
    checklistSection: '12. Facilities Module',
    pages: [
      {
        path: '/facilities',
        label: 'Facilities dashboard',
        anyPermission: FACILITY_ENTRY_PERMISSIONS,
        module: 'facilities',
      },
      {
        path: '/facilities/:id',
        label: 'Facility detail',
        anyPermission: FACILITY_ENTRY_PERMISSIONS,
        module: 'facilities',
      },
      {
        path: '/facilities/maintenance',
        label: 'Facility maintenance',
        anyPermission: FACILITY_ENTRY_PERMISSIONS,
        module: 'facilities',
      },
      {
        path: '/facilities/inspections',
        label: 'Facility inspections',
        anyPermission: FACILITY_ENTRY_PERMISSIONS,
        module: 'facilities',
      },
      {
        path: '/facilities/print-labels',
        label: 'Print facility labels',
        anyPermission: FACILITY_ENTRY_PERMISSIONS,
        module: 'facilities',
      },
      {
        path: '/facilities/settings',
        label: 'Facility settings',
        permission: 'facilities.manage',
        module: 'facilities',
      },
      { path: '/locations', label: 'Locations' },
      {
        path: '/locations/qr-codes',
        label: 'Room QR codes',
        anyPermission: [
          'locations.manage',
          'facilities.manage',
          'apparatus.view',
          'locations.manage_nfc_tags',
          'apparatus.manage_nfc_tags',
        ],
      },
      {
        path: '/locations/card-readers',
        label: 'Card readers',
        anyPermission: ['locations.manage', 'facilities.manage', 'locations.manage_nfc_tags'],
      },
      { path: '/locations/:locationId/check-in', label: 'Room check-in (NFC tag landing)' },
    ],
  },
  {
    id: 'elections',
    label: 'Elections',
    description: 'Ballots, candidates and results. The voting page itself is public and listed above.',
    checklistSection: '8. Elections Module',
    pages: [
      { path: '/elections', label: 'Elections', module: 'elections' },
      { path: '/elections/:electionId/*', label: 'Election detail', module: 'elections' },
      { path: '/elections/settings', label: 'Election settings', permission: 'elections.manage', module: 'elections' },
      {
        path: '/elections/attendance',
        label: 'Election meeting attendance',
        permission: 'elections.manage',
        module: 'elections',
      },
      {
        path: '/elections/past-meetings',
        label: 'Confirm past meetings',
        permission: 'meetings.manage',
        module: 'elections',
      },
    ],
  },
  {
    id: 'minutes',
    label: 'Meetings & minutes',
    description: 'Meeting minutes, motions and approval.',
    checklistSection: '9. Meetings & Minutes',
    pages: [
      { path: '/minutes', label: 'Minutes', module: 'minutes' },
      {
        path: '/minutes/attendance',
        label: 'Meeting attendance dashboard',
        permission: 'meetings.manage',
        module: 'minutes',
      },
      {
        path: '/minutes/attendance/waiver-settings',
        label: 'Meeting waiver request settings',
        note: 'Forwards to Events settings, Attendance, Meeting waivers for an officer who manages events',
        permission: 'meetings.manage',
        module: 'minutes',
      },
      {
        path: '/minutes/attendance/waiver-report',
        label: 'Meeting waiver request report',
        permission: 'meetings.manage',
        module: 'minutes',
      },
      {
        path: '/meetings/waiver-requests',
        label: 'Meeting waiver requests',
        module: 'minutes',
        note: 'Only requests the viewer may decide or has decided',
      },
      {
        path: '/meetings/waiver-requests/:id',
        label: 'Meeting waiver decision',
        module: 'minutes',
        note: 'Opened from the approver email; ?action=approve|deny pre-selects only',
      },
      {
        path: '/minutes/outlines',
        label: 'Meeting outlines',
        permission: 'minutes.manage',
        module: 'minutes',
      },
      {
        path: '/minutes/settings',
        label: 'Minutes settings',
        permission: 'minutes.manage',
        module: 'minutes',
      },
      { path: '/minutes/:minutesId', label: 'Minutes detail', module: 'minutes' },
    ],
  },
  {
    id: 'forms',
    label: 'Custom forms',
    description: 'The form builder. The submission side is the public /f/:slug page listed above.',
    checklistSection: '11. Custom Forms Module',
    pages: [{ path: '/forms', label: 'Forms', permission: 'forms.manage', module: 'forms' }],
  },
  {
    id: 'communications',
    label: 'Communications & notifications',
    description: 'The bell, the inbox, and the admin screens that send. Every notice must also arrive by email.',
    checklistSection: '14. Notifications, Messages & Email',
    pages: [
      { path: '/notifications', label: 'Notifications', module: 'notifications' },
      { path: '/messages', label: 'Message inbox' },
      { path: '/messages/:messageId', label: 'Message detail' },
      { path: '/communications/messages', label: 'Messages administration', permission: 'notifications.manage' },
      {
        path: '/communications/email-templates',
        label: 'Email templates',
        anyPermission: ['settings.manage', 'organization.update_settings'],
      },
      {
        path: '/communications/member-emails',
        label: 'Member emails & texts',
        anyPermission: ['settings.manage', 'organization.update_settings', 'notifications.manage'],
      },
      {
        path: '/communications/member-emails/opt-outs',
        label: 'Member email opt-outs',
        anyPermission: ['settings.manage', 'organization.update_settings', 'notifications.manage'],
      },
      {
        path: '/communications/photo-use-consent',
        label: 'Photo use consent',
        anyPermission: ['users.view_consents', 'notifications.manage', 'members.manage', 'users.edit'],
      },
      { path: '/suggestions', label: 'Suggestions' },
      {
        path: '/communications/suggestion-boxes',
        label: 'Suggestion box administration',
        permission: 'suggestions.manage',
      },
    ],
  },
  {
    id: 'storefront',
    label: 'Department store',
    description: 'Browsing, checkout and the store console.',
    checklistSection: '16. Organization & Settings',
    pages: [
      { path: '/store', label: 'Store', permission: 'storefront.view', module: 'storefront' },
      { path: '/store/checkout', label: 'Checkout', permission: 'storefront.view', module: 'storefront' },
      { path: '/store/orders', label: 'My orders', permission: 'storefront.view', module: 'storefront' },
      {
        path: '/inventory/admin/store',
        label: 'Store administration',
        permission: 'storefront.manage',
        module: 'storefront',
      },
      { path: '/store/admin', label: 'Store administration (legacy URL)', redirectsTo: '/inventory/admin/store' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    description: 'Budgets, purchase requests, expenses, check requests and dues.',
    checklistSection: '31. Finance Module — Dues & Payments',
    pages: [
      { path: '/finance', label: 'Finance dashboard', permission: 'finance.view', module: 'finance' },
      { path: '/finance/budgets', label: 'Budgets', permission: 'finance.view', module: 'finance' },
      {
        path: '/finance/budgets/:id',
        label: 'Budget detail',
        note: 'finance.view, or the member who owns the line (read-only); anyone else gets “Budget not found”',
        module: 'finance',
      },
      {
        path: '/finance/my-budgets',
        label: 'My budgets',
        note: 'The budget lines whose owner position the member holds; empty for everyone else',
        module: 'finance',
      },
      {
        path: '/finance/budget-requests',
        label: "Next year's budget",
        note: "A line owner's requests for a draft fiscal year's lines, and new-line proposals; empty for everyone else",
        module: 'finance',
      },
      {
        path: '/finance/budget-requests/review',
        label: 'Budget requests (review)',
        anyPermission: ['finance.manage', 'finance.budget_review'],
        module: 'finance',
      },
      {
        path: '/finance/budget-amendments',
        label: 'Budget amendments (pending)',
        anyPermission: ['finance.manage', 'finance.budget_review'],
        module: 'finance',
      },
      {
        path: '/finance/purchase-requests',
        label: 'Purchase requests',
        anyPermission: FINANCE_REQUEST_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/purchase-requests/new',
        label: 'New purchase request',
        anyPermission: FINANCE_REQUEST_WRITE_GATE,
        module: 'finance',
      },
      {
        path: '/finance/purchase-requests/:id',
        label: 'Purchase request detail',
        anyPermission: FINANCE_APPROVER_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/purchase-requests/:id/edit',
        label: 'Edit purchase request',
        anyPermission: FINANCE_REQUEST_WRITE_GATE,
        module: 'finance',
      },
      {
        path: '/finance/expenses',
        label: 'Expense reports',
        anyPermission: FINANCE_REQUEST_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/expenses/new',
        label: 'New expense report',
        anyPermission: FINANCE_REQUEST_WRITE_GATE,
        module: 'finance',
      },
      {
        path: '/finance/expenses/:id',
        label: 'Expense report detail',
        anyPermission: FINANCE_APPROVER_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/check-requests',
        label: 'Check requests',
        anyPermission: FINANCE_REQUEST_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/check-requests/new',
        label: 'New check request',
        anyPermission: FINANCE_REQUEST_WRITE_GATE,
        module: 'finance',
      },
      {
        path: '/finance/check-requests/:id',
        label: 'Check request detail',
        anyPermission: FINANCE_APPROVER_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/reimbursement-requests',
        label: 'Reimbursement requests',
        anyPermission: FINANCE_REQUEST_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/reimbursement-requests/new',
        label: 'New reimbursement request',
        anyPermission: FINANCE_REQUEST_WRITE_GATE,
        module: 'finance',
      },
      {
        path: '/finance/reimbursement-requests/:id',
        label: 'Reimbursement request detail',
        anyPermission: FINANCE_APPROVER_READ_GATE,
        module: 'finance',
      },
      {
        path: '/finance/reimbursement-requests/:id/edit',
        label: 'Edit reimbursement request',
        anyPermission: FINANCE_REQUEST_WRITE_GATE,
        module: 'finance',
      },
      {
        path: '/finance/my-dues',
        label: 'My dues',
        note: "The member's own dues: owed, paid, due dates and late fees; empty for a member with none",
        module: 'finance',
      },
      { path: '/finance/dues', label: 'Dues management', permission: 'finance.view', module: 'finance' },
      { path: '/finance/reports', label: 'Finance reports', permission: 'finance.view', module: 'finance' },
      {
        path: '/finance/screening-invoices',
        label: 'Screening invoices',
        note: 'Clinic invoices and the screening visits each covers: member, date and cost only',
        anyPermission: ['finance.manage', 'medical_screening.manage'],
        module: 'finance',
      },
      {
        path: '/finance/approvals',
        label: 'Approvals',
        anyPermission: ['finance.approve', 'finance.request'],
        module: 'finance',
      },
      { path: '/finance/settings', label: 'Fiscal year settings', permission: 'finance.manage', module: 'finance' },
      {
        path: '/finance/settings/approval-chains',
        label: 'Approval chains',
        permission: 'finance.configure_approvals',
        module: 'finance',
      },
      {
        path: '/finance/settings/quickbooks',
        label: 'QuickBooks export settings',
        permission: 'finance.manage',
        module: 'finance',
      },
      {
        path: '/finance/settings/reimbursement-types',
        label: 'Reimbursement types',
        permission: 'finance.manage',
        module: 'finance',
      },
    ],
  },
  {
    id: 'links',
    label: 'Short Links',
    description: 'Short addresses on the department’s own site, their QR codes and their click counts.',
    pages: [
      {
        path: '/links',
        label: 'Short links',
        anyPermission: ['links.view', 'links.manage'],
        module: 'links',
        note: 'Creating, editing and deleting need links.manage. Opening a link’s /go/ address in a private window should redirect and add a click.',
      },
      {
        path: '/links/:linkId',
        label: 'Link clicks',
        anyPermission: ['links.view', 'links.manage'],
        module: 'links',
        note: 'Reached from a link in the list; needs a link that has been followed at least once to show figures.',
      },
    ],
  },
  {
    id: 'history',
    label: 'History',
    description: 'The department archive: past members, the Honor Roll, titles and the clearance list.',
    pages: [
      { path: '/history', label: 'History home', module: 'history' },
      { path: '/history/people', label: 'Member records', module: 'history' },
      { path: '/history/people/new', label: 'Add a past member', permission: 'history.manage', module: 'history' },
      {
        path: '/history/people/:personId',
        label: 'Past member',
        module: 'history',
        note: 'Members see the published view; the Historian also sees research fields, publication and clearance.',
      },
      {
        path: '/history/people/:personId/edit',
        label: 'Edit a past member',
        permission: 'history.manage',
        module: 'history',
      },
      {
        path: '/history/people/:personId/merge',
        label: 'Merge two records',
        permission: 'history.manage',
        module: 'history',
      },
      { path: '/history/import', label: 'Import a roster', permission: 'history.manage', module: 'history' },
      { path: '/history/media', label: 'Photos and media', module: 'history' },
      {
        path: '/history/media/upload',
        label: 'Upload photos and media',
        permission: 'history.manage',
        module: 'history',
        note: 'Up to 25 files at once, each sent separately; one refused file does not stop the rest.',
      },
      {
        path: '/history/media/:mediaId',
        label: 'Photo or media item',
        module: 'history',
        note: 'Members see the stripped viewing copy; keepers also see consent answers and the original download.',
      },
      {
        path: '/history/media/:mediaId/edit',
        label: 'Edit a photo or media item',
        permission: 'history.manage',
        module: 'history',
      },
      { path: '/history/documents', label: 'Documents', module: 'history' },
      {
        path: '/history/documents/upload',
        label: 'Upload documents',
        permission: 'history.manage',
        module: 'history',
        note: 'PDFs and scans, up to 25 at once; a Word file is refused with a note to convert it to PDF.',
      },
      {
        path: '/history/documents/:documentId',
        label: 'Document',
        module: 'history',
        note: 'Open shows the stripped copy in a new tab; keepers also see the original download and research notes.',
      },
      {
        path: '/history/documents/:documentId/edit',
        label: 'Edit a document',
        permission: 'history.manage',
        module: 'history',
      },
      {
        path: '/history/timeline',
        label: 'Timeline',
        module: 'history',
        note: 'Events and milestones by decade; titles appear only when switched on in settings and dated.',
      },
      { path: '/history/events', label: 'Historical events', module: 'history' },
      { path: '/history/events/new', label: 'Add an event', permission: 'history.manage', module: 'history' },
      {
        path: '/history/events/:eventId',
        label: 'Event',
        module: 'history',
        note: 'Members see only the linked people, apparatus, photos and documents that are published.',
      },
      {
        path: '/history/events/:eventId/edit',
        label: 'Edit an event',
        permission: 'history.manage',
        module: 'history',
      },
      { path: '/history/articles', label: 'Articles', module: 'history' },
      {
        path: '/history/articles/new',
        label: 'Write an article',
        permission: 'history.manage',
        module: 'history',
      },
      {
        path: '/history/articles/:articleId',
        label: 'Article',
        module: 'history',
        note: 'Members see only the photos and links that are published; the PDF and Word downloads hold the same page.',
      },
      {
        path: '/history/articles/:articleId/edit',
        label: 'Edit an article',
        permission: 'history.manage',
        module: 'history',
      },
      { path: '/history/apparatus', label: 'Historical apparatus', module: 'history' },
      {
        path: '/history/apparatus/new',
        label: 'Add an apparatus',
        permission: 'history.manage',
        module: 'history',
        note: 'With the Apparatus module on, a record can start from a fleet truck; only descriptive details are copied.',
      },
      { path: '/history/apparatus/:apparatusId', label: 'Historical apparatus record', module: 'history' },
      {
        path: '/history/apparatus/:apparatusId/edit',
        label: 'Edit an apparatus',
        permission: 'history.manage',
        module: 'history',
      },
      { path: '/history/stations', label: 'Stations', module: 'history' },
      {
        path: '/history/stations/new',
        label: 'Add a station',
        permission: 'history.manage',
        module: 'history',
        note: 'With the Facilities module on, a station can start from a facility; its name, number and address are copied once.',
      },
      { path: '/history/stations/:stationId', label: 'Station', module: 'history' },
      {
        path: '/history/stations/:stationId/edit',
        label: 'Edit a station',
        permission: 'history.manage',
        module: 'history',
      },
      { path: '/history/albums', label: 'Albums', module: 'history' },
      { path: '/history/albums/:albumId', label: 'Album', module: 'history' },
      {
        path: '/history/import/:importId',
        label: 'Review a roster import',
        permission: 'history.manage',
        module: 'history',
        note: 'Decide each row, answer unfamiliar titles, then import; after import, remove untouched records.',
      },
      { path: '/history/honor-roll', label: 'Honor Roll', module: 'history' },
      {
        path: '/history/clearance/:requestId',
        label: 'Clearance review',
        module: 'history',
        note: 'Opens for the archive keepers, the submitter and holders of a step position on the request.',
      },
      {
        path: '/history/settings',
        label: 'Titles and clearance list',
        anyPermission: ['history.manage', 'settings.manage'],
        module: 'history',
      },
    ],
  },
  {
    id: 'grants',
    label: 'Grants & fundraising',
    description: 'Grant applications, campaigns, donors and donations.',
    pages: [
      { path: '/grants', label: 'Grants dashboard', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/opportunities', label: 'Grant opportunities', permission: 'fundraising.view', module: 'grants' },
      {
        path: '/grants/opportunities/new',
        label: 'New grant opportunity',
        permission: 'fundraising.manage',
        module: 'grants',
      },
      {
        path: '/grants/opportunities/:id/edit',
        label: 'Edit grant opportunity',
        permission: 'fundraising.manage',
        module: 'grants',
      },
      { path: '/grants/applications', label: 'Grant applications', permission: 'fundraising.view', module: 'grants' },
      {
        path: '/grants/applications/new',
        label: 'New grant application',
        permission: 'fundraising.manage',
        module: 'grants',
      },
      { path: '/grants/applications/:id', label: 'Grant detail', permission: 'fundraising.view', module: 'grants' },
      {
        path: '/grants/applications/:id/edit',
        label: 'Edit grant application',
        permission: 'fundraising.manage',
        module: 'grants',
      },
      { path: '/grants/campaigns', label: 'Campaigns', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/donors', label: 'Donors', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/donations', label: 'Donations', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/donations/new', label: 'Record donation', permission: 'fundraising.manage', module: 'grants' },
      {
        path: '/grants/donations/:donationId/edit',
        label: 'Edit donation',
        permission: 'fundraising.manage',
        module: 'grants',
      },
      { path: '/grants/pledges', label: 'Pledges', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/events', label: 'Fundraising events', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/zeffy', label: 'Zeffy', permission: 'fundraising.view', module: 'grants' },
      { path: '/grants/reports', label: 'Fundraising reports', permission: 'fundraising.view', module: 'grants' },
    ],
  },
  {
    id: 'admin-hours',
    label: 'Administrative hours',
    description: 'Clocking administrative time and the category setup behind it.',
    checklistSection: '20. Admin Hours Module',
    pages: [
      { path: '/admin-hours', label: 'Admin hours' },
      { path: '/admin-hours/:categoryId/clock-in', label: 'Clock in' },
      { path: '/admin-hours/categories/:categoryId/qr-code', label: 'Category QR code' },
      { path: '/admin-hours/manage', label: 'Manage admin hours', permission: 'admin_hours.manage' },
    ],
  },
  {
    id: 'reports',
    label: 'Reports & analytics',
    description: 'Cross-module reporting and the analytics dashboards.',
    checklistSection: '15. Dashboard & Reports',
    pages: [
      { path: '/reports', label: 'Reports', permission: 'reports.view', module: 'reports' },
      { path: '/reports/saved', label: 'Saved reports', permission: 'reports.view', module: 'reports' },
      {
        path: '/reports/evaluations',
        label: 'Member evaluations (setup)',
        anyPermission: ['evaluations.configure', 'evaluations.manage'],
        module: 'reports',
      },
      {
        path: '/reports/evaluations/templates/:templateId',
        label: 'Evaluation template builder',
        permission: 'evaluations.configure',
        module: 'reports',
      },
      {
        path: '/reports/evaluations/conduct',
        label: 'Evaluations',
        anyPermission: ['evaluations.conduct', 'evaluations.view_all', 'evaluations.manage'],
        module: 'reports',
      },
      { path: '/reports/evaluations/mine', label: 'My evaluations', module: 'reports' },
      { path: '/reports/evaluations/:evaluationId', label: 'Evaluation', module: 'reports' },
      { path: '/admin/analytics', label: 'Analytics dashboard', permission: 'analytics.view' },
      { path: '/admin/platform-analytics', label: 'Platform analytics', permission: 'settings.manage' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings & administration',
    description: 'Department configuration, positions and permissions, integrations and the security consoles.',
    checklistSection: '16. Organization & Settings',
    pages: [
      { path: '/settings', label: 'Organization settings', permission: 'settings.manage' },
      { path: '/setup', label: 'Department setup', permission: 'settings.manage' },
      {
        path: '/settings/roles',
        label: 'Positions & permissions',
        permission: 'positions.manage_permissions',
        note: 'Where the gates on every other row here are granted',
      },
      {
        path: '/integrations',
        label: 'Integrations',
        anyPermission: INTEGRATIONS_ENTRY_PERMISSIONS,
        module: 'integrations',
      },
      {
        path: '/integrations/:integrationId',
        label: 'Integration detail',
        permission: 'integrations.manage',
        module: 'integrations',
      },
      {
        path: '/integrations/historical-import',
        label: 'Historical data import',
        permission: 'integrations.historical_import',
        module: 'integrations',
        note: 'IT Manager only by default',
      },
      {
        path: '/integrations/historical-import/:importId',
        label: 'Historical data import — one export',
        permission: 'integrations.historical_import',
        module: 'integrations',
      },
      {
        path: '/integrations/mysql-database',
        label: "MySQL Database — another application's tables",
        permission: 'integrations.historical_import',
        module: 'integrations',
        note: 'IT Manager only by default',
      },
      {
        path: '/claude/authorize',
        label: 'Connect Claude (consent)',
        module: 'integrations',
        note: 'Reached from an MCP client through /api/oauth/authorize?…, which sets ?request=',
      },
      { path: '/claude/connections', label: 'My Claude connections', module: 'integrations' },
      {
        path: '/admin/public-portal',
        label: 'Public portal administration',
        permission: 'settings.manage',
        module: 'public_info',
      },
      {
        path: '/admin/public-website',
        label: 'Public website settings',
        permission: 'settings.manage',
        module: 'public_info',
        note: 'The published pages are served on the public website port (PUBLIC_SITE_PORT), not in this app',
      },
      {
        path: '/admin/public-website/news',
        label: 'Public website news posts',
        permission: 'settings.manage',
        module: 'public_info',
        note: 'Reached from the News page of the public website editor',
      },
      { path: '/admin/audit-log', label: 'Audit log', permission: 'audit.view' },
      { path: '/admin/security-alerts', label: 'Security alerts', permission: 'audit.view' },
      { path: '/admin/errors', label: 'Error monitoring', permission: 'audit.view' },
      { path: '/admin/stations', label: 'Shared stations', permission: 'system.manage_stations' },
      { path: '/station-sign-in', label: 'Sign in at a station', note: 'Opened by the QR code on a shared station' },
      {
        path: '/station',
        label: 'Shared station screen',
        note: 'What a station shows with nobody signed in. On your own computer it offers to set one up; go back to leave it.',
      },
      {
        path: '/station/home',
        label: 'Station home',
        note: 'Only while signed in at a station; elsewhere it opens the Dashboard',
      },
      {
        path: '/ip-security',
        label: 'IP security',
        anyPermission: ['security.manage', 'settings.manage'],
      },
      { path: '/ip-security/my-requests', label: 'My IP exception requests' },
    ],
  },
];

/** Every page in the registry, flattened, in the order the groups declare. */
export const ALL_TEST_PAGES: readonly (TestPageEntry & { groupId: string })[] = TESTING_GROUPS.flatMap((group) =>
  group.pages.map((page) => ({ ...page, groupId: group.id }))
);

/** The `:param` segments of a route pattern, in order. */
export const routeParams = (path: string): string[] =>
  [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1] ?? '');

/**
 * Substitute recorded sample values into a route pattern.
 *
 * Returns null while any parameter is still blank: a URL with a literal
 * `:id` in it resolves to no route, and the tester would land on "Page not found"
 * for a link the registry itself built.
 */
export const buildTestUrl = (path: string, values: Record<string, string>): string | null => {
  const params = routeParams(path);
  if (params.some((param) => !values[param]?.trim())) return null;
  return params.reduce((url, param) => url.replace(`:${param}`, encodeURIComponent(values[param]?.trim() ?? '')), path);
};
