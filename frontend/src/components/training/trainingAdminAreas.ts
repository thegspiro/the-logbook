/**
 * Training Administration's navigation: seven areas, each a short list of
 * destinations, every destination with a one-line hint.
 *
 * The hub used to file its thirty-one destinations under six sections, three
 * of them behind a "More" menu, and the section names did not say what was in
 * them — "Setup" held requirements next to import history and the headline
 * metrics, and skill evaluations sat under Setup while skills testing had a
 * section of its own. The areas below group by the officer's task instead.
 *
 * URLs stay `?page=<area>&tab=<destination>`. Destination ids are unique across
 * the hub, which is what lets every older link keep resolving: `?page=setup`
 * and `?page=skills-testing` no longer name an area, and a bare `?tab=` never
 * did, so both are resolved by the destination alone. Links elsewhere in the
 * app (dashboard widgets, onboarding steps, the backend's attention queue)
 * still use the older section ids and must keep working unchanged.
 */

import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Award,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Brain,
  Building2,
  CalendarClock,
  CalendarDays,
  CalendarX,
  ClipboardCheck,
  ClipboardList,
  CopyCheck,
  Eye,
  FileBarChart,
  FileCheck2,
  FileSpreadsheet,
  FileStack,
  FileText,
  Gauge,
  GraduationCap,
  Grid3x3,
  History,
  Inbox,
  LayoutDashboard,
  Library,
  Link2,
  LineChart,
  ListChecks,
  PencilRuler,
  PenLine,
  Plug,
  Repeat,
  Route,
  SearchCheck,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Tags,
  Telescope,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { AdminAttentionItem } from '../../types/adminHub';
import { PracticalSkillsMethod } from '../../constants/enums';

export type TrainingAdminAreaId =
  'dashboard' | 'records' | 'curriculum' | 'evaluations' | 'enhancements' | 'compliance' | 'settings';

export interface TrainingAdminDestination {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  /**
   * Permissions, any one of which the viewer needs on top of the hub's own
   * `training.manage` to be offered this destination. Absent means the hub's
   * gate is enough.
   */
  anyPermission?: readonly string[];
  /**
   * Extra words the command palette matches this destination on, beyond its
   * label and hint — a fuller name a short tab label leaves out.
   */
  keywords?: readonly string[];
}

export interface TrainingAdminArea {
  id: TrainingAdminAreaId;
  label: string;
  description: string;
  icon: LucideIcon;
  destinations: TrainingAdminDestination[];
}

/**
 * Who may use the compliance configuration screen. Thresholds and profiles
 * decide who reads as compliant, so the screen, and everything it loads and
 * saves, takes `compliance.manage`, not `training.manage`. Every link to that
 * screen from inside the hub is gated on this list, so none is offered to
 * someone it would turn away.
 */
export const COMPLIANCE_CONFIG_PERMISSIONS: readonly string[] = ['compliance.manage'];

export const TRAINING_ADMIN_AREAS: TrainingAdminArea[] = [
  {
    // Id kept from the section this replaces, so `?page=dashboard` links resolve as-is.
    id: 'dashboard',
    label: 'Overview',
    description: 'Where the department stands today',
    icon: LayoutDashboard,
    destinations: [
      { id: 'overview', label: 'Dashboard', hint: 'Compliance, hours and what needs you', icon: Gauge },
      { id: 'compliance', label: 'Compliance Matrix', hint: 'Every member against every requirement', icon: Grid3x3 },
      { id: 'expiring-certs', label: 'Expiring Certs', hint: 'Certifications about to lapse', icon: CalendarClock },
      { id: 'waivers', label: 'Training Waivers', hint: 'Leave and exemptions from requirements', icon: FileCheck2 },
    ],
  },
  {
    id: 'records',
    label: 'Records',
    description: 'Training that happened, and approving it',
    icon: ClipboardList,
    destinations: [
      { id: 'submissions', label: 'Submissions to Review', hint: 'Member-submitted training to approve', icon: Inbox },
      {
        id: 'waiver-requests',
        label: 'Waiver Requests',
        hint: 'Members asking to be excused from a session',
        icon: CalendarX,
        keywords: ['attendance waiver requests', 'excused'],
      },
      {
        id: 'waiver-report',
        label: 'Waiver Report',
        hint: 'Every waiver request and its outcome, with a CSV export',
        icon: FileSpreadsheet,
        keywords: ['attendance waiver report', 'export', 'csv'],
      },
      { id: 'sessions', label: 'Sessions', hint: 'Scheduled classes and their attendance', icon: CalendarDays },
      {
        id: 'double-credit',
        label: 'Possible Double Credit',
        hint: 'Event credit beside another record of the same class',
        icon: CopyCheck,
        keywords: ['duplicate records', 'double counted hours'],
      },
      { id: 'cohorts', label: 'Course Cohorts', hint: 'Groups taking a course together', icon: Users },
      { id: 'shift-reports', label: 'Shift Reports', hint: 'Training logged on shift', icon: FileText },
      {
        id: 'member-status',
        label: 'Monthly Status',
        hint: 'Training done in a month, and each member’s standing',
        icon: BarChart3,
      },
    ],
  },
  {
    id: 'curriculum',
    label: 'Curriculum',
    description: 'What members must complete, and the courses that count',
    icon: BookOpen,
    destinations: [
      {
        id: 'requirements',
        label: 'Requirements',
        hint: 'Hours, certifications and courses members owe',
        icon: ListChecks,
      },
      { id: 'courses', label: 'Course Library', hint: 'Courses the department teaches or accepts', icon: Library },
      {
        id: 'course-links',
        label: 'Course Links',
        hint: 'Link records that name no course, so they count',
        icon: Link2,
        keywords: ['unlinked courses', 'match course names'],
      },
      { id: 'pipelines', label: 'Programs', hint: 'Step-by-step paths toward a role', icon: Route },
      {
        id: 'qualifications',
        label: 'Qualifications',
        hint: 'Specialties the department certifies for its own seats',
        icon: BadgeCheck,
        keywords: ['department qualifications', 'custom qualification', 'speciality', 'specialty'],
      },
    ],
  },
  {
    id: 'evaluations',
    label: 'Evaluations',
    // Names both practical-skills systems, which is what an unknown method
    // shows; `trainingAdminAreasFor` narrows it once the method is known.
    description: 'Skill sign-offs, skills tests and knowledge tests',
    icon: ClipboardCheck,
    destinations: [
      { id: 'skill-evaluations', label: 'Skill Evaluations', hint: 'Practical sign-off checklists', icon: Award },
      { id: 'knowledge-tests', label: 'Knowledge Tests', hint: 'Written tests and their questions', icon: Brain },
      { id: 'templates', label: 'Skills Test Templates', hint: 'Station sheets for skills testing', icon: FileStack },
      { id: 'tests', label: 'Skills Test Records', hint: 'Results of the tests conducted', icon: ClipboardCheck },
    ],
  },
  {
    // Id kept from the section this replaces, so `?page=enhancements` links resolve as-is.
    id: 'enhancements',
    label: 'Program Management',
    description: 'Recertification, instructors and how well training works',
    icon: TrendingUp,
    destinations: [
      {
        id: 'recertification',
        label: 'Recertification',
        hint: 'Renewal pathways for each certification',
        icon: Repeat,
      },
      { id: 'competency', label: 'Competency', hint: 'Skill proficiency over time', icon: Target },
      { id: 'instructors', label: 'Instructors', hint: 'Who may teach and evaluate what', icon: GraduationCap },
      { id: 'effectiveness', label: 'Effectiveness', hint: 'Course evaluations and outcomes', icon: LineChart },
      { id: 'multi-agency', label: 'Multi-Agency', hint: 'Joint training with partner agencies', icon: Building2 },
      { id: 'reports', label: 'Reports', hint: 'Training reports and analytics', icon: FileBarChart },
    ],
  },
  {
    id: 'compliance',
    label: 'Compliance Reporting',
    description: 'ISO, NFPA 1401 and the annual attestation',
    icon: Shield,
    destinations: [
      { id: 'annual-report', label: 'Annual Report', hint: 'Year-end compliance summary', icon: FileSpreadsheet },
      { id: 'iso-readiness', label: 'ISO Readiness', hint: 'Scoring against ISO training credit', icon: BadgeCheck },
      { id: 'record-completeness', label: 'Record Quality', hint: 'NFPA 1401 record completeness', icon: SearchCheck },
      { id: 'attestations', label: 'Attestations', hint: 'Formal officer sign-off', icon: PenLine },
      { id: 'forecast', label: 'Forecast', hint: 'Who is heading out of compliance', icon: Telescope },
    ],
  },
  {
    id: 'settings',
    label: 'Settings & Data',
    description: 'How training is recorded, imported and summarised',
    icon: SlidersHorizontal,
    destinations: [
      {
        id: 'manual-entry',
        label: 'Manual Entry',
        hint: 'How officers log shift hours without a shift record',
        icon: PencilRuler,
        keywords: ['manual entry rules'],
      },
      {
        id: 'practical-skills',
        label: 'Practical Skills',
        hint: 'Skills Testing, or sign-offs on shift reports',
        icon: Award,
      },
      {
        id: 'member-visibility',
        label: 'Member Visibility',
        hint: 'What members see of their own training, and how shift reports are rated',
        icon: Eye,
        keywords: ['member visibility settings', 'rating scale', 'report review'],
      },
      {
        id: 'session-waivers',
        label: 'Session Waivers',
        hint: 'Whether members may ask to be excused from a session',
        icon: CalendarX,
        keywords: ['session waiver requests', 'attendance waiver policy'],
      },
      {
        id: 'shift-evaluations',
        label: 'Shift Evaluations',
        hint: 'Evaluation forms for trainees and crews',
        icon: ClipboardList,
      },
      {
        id: 'categories',
        label: 'Categories',
        hint: 'What training is filed under, such as Fire or EMS',
        icon: Tags,
        keywords: ['training categories', 'subcategories'],
      },
      {
        // A way in from Settings & Data, where officers look for setup; the
        // requirements themselves stay under Curriculum, which this links to.
        // Its id differs from Curriculum's `requirements` because destination
        // ids must be unique across the hub for the flat `?tab=` links.
        id: 'requirements-link',
        label: 'Requirements',
        hint: 'Hours, certifications and courses members owe — opens Curriculum',
        icon: ListChecks,
      },
      {
        id: 'compliance-settings',
        // Short so all of Settings & Data fits a 1280px screen; the palette
        // still finds it by its full name.
        label: 'Compliance',
        hint: 'Thresholds, profiles and scheduled compliance reports',
        icon: ShieldCheck,
        keywords: ['compliance settings'],
        anyPermission: COMPLIANCE_CONFIG_PERMISSIONS,
      },
      { id: 'integrations', label: 'Integrations', hint: 'Connections to outside training systems', icon: Plug },
      {
        id: 'import',
        label: 'Import History',
        hint: 'Upload training completed before The Logbook',
        icon: History,
        keywords: ['import past training'],
      },
      { id: 'metrics', label: 'Headline Metrics', hint: 'The figures shown at the top of this page', icon: Activity },
    ],
  },
];

/**
 * The destinations each practical-skills system owns. A department runs one,
 * and the other's destinations are left out of the hub; its records are kept.
 */
const SYSTEM_DESTINATIONS: Record<PracticalSkillsMethod, readonly string[]> = {
  [PracticalSkillsMethod.SKILLS_TESTING]: ['templates', 'tests'],
  [PracticalSkillsMethod.SHIFT_SIGNOFFS]: ['skill-evaluations'],
};

/** Whether `method` hides this destination. An unknown method hides nothing. */
export const isHiddenByPracticalSkills = (destinationId: string, method: PracticalSkillsMethod | null): boolean =>
  method !== null &&
  Object.entries(SYSTEM_DESTINATIONS).some(([owner, ids]) => owner !== method && ids.includes(destinationId));

/** The Evaluations card's line under each method, so it names only what the area holds. */
const EVALUATIONS_DESCRIPTION: Record<PracticalSkillsMethod, string> = {
  [PracticalSkillsMethod.SKILLS_TESTING]: 'Skills tests and knowledge tests',
  [PracticalSkillsMethod.SHIFT_SIGNOFFS]: 'Skill sign-offs and knowledge tests',
};

/** Whether a viewer holding these permissions may be offered the destination. */
export const isPermittedDestination = (
  destination: TrainingAdminDestination,
  checkPermission: (permission: string) => boolean
): boolean => !destination.anyPermission || destination.anyPermission.some(checkPermission);

/** The hub as this department and this viewer see it. */
export const trainingAdminAreasFor = (
  method: PracticalSkillsMethod | null,
  checkPermission: (permission: string) => boolean
): TrainingAdminArea[] =>
  TRAINING_ADMIN_AREAS.map((area) => ({
    ...area,
    description: area.id === 'evaluations' && method !== null ? EVALUATIONS_DESCRIPTION[method] : area.description,
    destinations: area.destinations.filter(
      (destination) =>
        !isHiddenByPracticalSkills(destination.id, method) && isPermittedDestination(destination, checkPermission)
    ),
  }));

/** Element ids shared by the nav's tabs and the panels the page renders for them. */
export const areaTabId = (area: string) => `training-admin-area-tab-${area}`;
export const areaPanelId = (area: string) => `training-admin-area-panel-${area}`;
export const tabId = (area: string, tab: string) => `training-admin-tab-${area}-${tab}`;
export const tabPanelId = (area: string, tab: string) => `training-admin-tabpanel-${area}-${tab}`;

/**
 * The Programs destination lists the department's existing programs; the
 * create wizard is a view within it rather than a destination of its own, so
 * the hub nav still names one Programs tab and a tap on it returns to the list.
 */
export const PROGRAM_WIZARD_VIEW = 'new';
export const MANAGE_PROGRAMS_HREF = '/training/admin?page=curriculum&tab=pipelines';
export const NEW_PROGRAM_HREF = `${MANAGE_PROGRAMS_HREF}&view=${PROGRAM_WIZARD_VIEW}`;

/** Curriculum's Course Library, where courses are added and edited. */
export const MANAGE_COURSES_HREF = '/training/admin?page=curriculum&tab=courses';

/** Curriculum's Requirements destination, which Settings & Data links to. */
export const REQUIREMENTS_HREF = '/training/admin?page=curriculum&tab=requirements';

/** Settings & Data's Member Visibility destination. */
export const MEMBER_VISIBILITY_HREF = '/training/admin?page=settings&tab=member-visibility';

/**
 * The same settings on a page of their own, for someone who may change them
 * (`training.configure`) but cannot open the hub (`training.manage`).
 */
export const MEMBER_VISIBILITY_PAGE_PATH = '/training/member-visibility';

/** The compliance configuration screen, a route of its own outside the hub. */
export const COMPLIANCE_CONFIG_HREF = '/training/compliance-config';

const DEFAULT_LOCATION = { area: 'dashboard', tab: 'overview' } as const;

/** Where the retired section ids land when the URL names no destination. */
const RETIRED_AREA_DEFAULTS: Record<string, TrainingAdminAreaId> = {
  setup: 'curriculum',
  'skills-testing': 'evaluations',
};

export interface TrainingAdminLocation {
  area: TrainingAdminAreaId;
  tab: string;
}

export const getTrainingAdminArea = (
  id: TrainingAdminAreaId,
  areas: TrainingAdminArea[] = TRAINING_ADMIN_AREAS
): TrainingAdminArea => {
  const area = areas.find((candidate) => candidate.id === id);
  if (!area) throw new Error(`Unknown training admin area: ${id}`);
  return area;
};

const areaOfTab = (tab: string, areas: TrainingAdminArea[]): TrainingAdminArea | undefined =>
  areas.find((area) => area.destinations.some((destination) => destination.id === tab));

const defaultTabOf = (area: TrainingAdminArea): string => area.destinations[0]?.id ?? DEFAULT_LOCATION.tab;

/**
 * Resolve the `page` / `tab` query parameters to an area and destination.
 *
 * A known destination wins over the page it is paired with: the destination
 * is unique, and the page may be a retired section id (`setup`) or absent
 * (the older flat `?tab=` links).
 */
export const resolveTrainingAdminLocation = (
  page: string | null,
  tab: string | null,
  areas: TrainingAdminArea[] = TRAINING_ADMIN_AREAS
): TrainingAdminLocation => {
  const byPage = areas.find((area) => area.id === page);
  if (byPage && tab && byPage.destinations.some((destination) => destination.id === tab)) {
    return { area: byPage.id, tab };
  }

  const byTab = tab ? areaOfTab(tab, areas) : undefined;
  if (byTab && tab) return { area: byTab.id, tab };

  const area =
    byPage ??
    (page && RETIRED_AREA_DEFAULTS[page] ? getTrainingAdminArea(RETIRED_AREA_DEFAULTS[page], areas) : undefined);
  if (area) return { area: area.id, tab: defaultTabOf(area) };

  return { ...DEFAULT_LOCATION };
};

/**
 * Open attention counts per destination, read from the hub summary's queue.
 *
 * The backend already decides what needs attention and links each item to the
 * destination that resolves it; the badges re-use those links rather than
 * counting anything again, so a badge can never disagree with the queue above
 * it. An item whose link is not a destination of this hub is ignored.
 */
export const attentionCountsByTab = (items: AdminAttentionItem[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const queryIndex = item.href.indexOf('?');
    if (queryIndex === -1 || !item.href.startsWith('/training/admin')) continue;
    const params = new URLSearchParams(item.href.slice(queryIndex + 1));
    const { tab } = resolveTrainingAdminLocation(params.get('page'), params.get('tab'));
    if (!params.get('tab') || tab !== params.get('tab')) continue;
    counts[tab] = (counts[tab] ?? 0) + item.count;
  }
  return counts;
};
