/**
 * Module System Types
 *
 * Defines the module structure for The Logbook platform.
 * Modules can be core (always enabled), recommended (enabled by default),
 * or optional (disabled by default).
 */

export type ModuleCategory = 'core' | 'recommended' | 'optional';

export interface Module {
  id: string;
  name: string;
  description: string;
  longDescription: string;
  category: ModuleCategory;
  enabled: boolean;
  canDisable: boolean;
  icon: string; // lucide-react icon name
  route: string;
  features: string[];
  requiresSetup?: boolean;
  setupDescription?: string;
  /** Module is planned but not yet implemented in the codebase. */
  comingSoon?: boolean;
}

export interface ModuleConfig {
  modules: Module[];
  lastUpdated: string;
}

export const AVAILABLE_MODULES: Module[] = [
  // ============================================
  // CORE MODULES (Always Enabled)
  // ============================================
  {
    id: 'dashboard',
    name: 'Dashboard',
    description: 'Overview of department activity and quick stats',
    longDescription:
      'Your central hub for department activity. See quick stats, recent incidents, upcoming shifts, and important announcements at a glance.',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'LayoutDashboard',
    route: '/dashboard',
    features: [
      'Real-time department statistics',
      'Recent activity feed',
      'Upcoming events and shifts',
      'Quick access to all modules',
      'Customizable widgets',
    ],
  },
  {
    id: 'membership',
    name: 'Membership Management',
    description: 'Member profiles, certifications, and contact information',
    longDescription:
      'Manage all aspects of your department membership. Track certifications, training records, contact information, and member status in one centralized location.',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'Users',
    route: '/members',
    features: [
      'Member profiles and contact info',
      'Certification tracking',
      'Training records',
      'Active/inactive status',
      'Role assignments',
      'Emergency contact information',
    ],
  },
  {
    id: 'scheduling',
    name: 'Scheduling',
    description: 'Duty rosters, shift scheduling, and calendar management',
    longDescription:
      'Create and manage duty rosters, track shift coverage, and maintain department calendars. Members can view their schedules and mark availability.',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'Calendar',
    route: '/scheduling',
    features: [
      'Shift scheduling and rosters',
      'Availability tracking',
      'Coverage requirements',
      'Calendar integration',
      'Automated notifications',
      'Swap shift requests',
    ],
  },
  {
    id: 'personal-settings',
    name: 'Personal Settings',
    description: 'Individual user preferences and profile management',
    longDescription:
      'Manage your personal profile, notification preferences, and account settings. Customize your experience and keep your information up to date.',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'UserCog',
    route: '/account',
    features: [
      'Profile management',
      'Notification preferences',
      'Password changes',
      'Email preferences',
      'Display settings',
    ],
  },
  {
    id: 'system-settings',
    name: 'System Settings',
    description: 'IT platform configuration and system administration',
    longDescription:
      'Administrative control panel for IT and system configuration. Manage users, configure integrations, and control system-wide settings. (Admin only)',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'Settings',
    route: '/settings',
    features: [
      'User and role management',
      'Email/storage/auth configuration',
      'Module management',
      'Backup and recovery settings',
      'Audit logs',
      'System health monitoring',
    ],
  },
  {
    id: 'documents',
    name: 'Documents & Files',
    description: 'Centralized document storage for SOPs, policies, and department files',
    longDescription:
      'Centralized document management for all department policies, procedures, and files. Used across training, compliance, and other modules for shared document access.',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'FileText',
    route: '/documents',
    features: [
      'Standard Operating Procedures',
      'Department policies',
      'Forms and templates library',
      'Document version control',
      'Access permissions',
      'Folder-based organization',
    ],
  },
  {
    id: 'forms',
    name: 'Custom Forms',
    description: 'Cross-module form builder for structured data collection',
    longDescription:
      'Reusable form builder that powers data collection across all modules. Create shift checkout forms, equipment inspections, training updates, incident reports, surveys, and any custom workflow.',
    category: 'core',
    enabled: true,
    canDisable: false,
    icon: 'FormInput',
    route: '/forms',
    features: [
      'Visual form builder with 16+ field types',
      'Cross-module deployment (scheduling, training, inventory)',
      'Public-facing forms with QR codes',
      'Submission management and CSV export',
      'Member lookup fields',
      'Cross-module integrations',
    ],
  },

  // ============================================
  // STANDARD MODULES (Enabled by Default)
  // ============================================
  {
    id: 'apparatus',
    name: 'Apparatus Management',
    description: 'Vehicle tracking, maintenance schedules, and equipment inventory',
    longDescription:
      'Track all department vehicles and their equipment. Maintain service schedules, log inspections, and monitor vehicle status and availability.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'Truck',
    route: '/apparatus',
    features: [
      'Vehicle inventory and tracking',
      'Maintenance schedules',
      'Equipment per vehicle',
      'Service history logs',
      'Inspection checklists',
      'Vehicle status and availability',
      'Fuel and mileage tracking',
    ],
  },
  {
    id: 'inventory',
    name: 'Inventory Management',
    description: 'Equipment tracking, supply levels, and procurement',
    longDescription:
      'Manage all department equipment and supplies. Track inventory levels, maintenance records, and procurement needs across all locations.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'Package',
    route: '/inventory',
    features: [
      'Equipment and supply tracking',
      'Low stock alerts',
      'Maintenance records',
      'Purchase orders',
      'Location-based inventory',
      'Asset depreciation tracking',
    ],
  },
  {
    id: 'training',
    name: 'Training & Certification',
    description: 'Course management, certification tracking, and compliance monitoring',
    longDescription:
      'Comprehensive training management system. Schedule courses, track certifications, monitor compliance, and maintain training records for all members.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'GraduationCap',
    route: '/training',
    features: [
      'Course scheduling and management',
      'Certification tracking and expiration alerts',
      'Training attendance records',
      'Compliance monitoring',
      'Instructor assignments',
      'Training materials library',
    ],
  },
  {
    id: 'facilities',
    name: 'Facilities Management',
    description: 'Building management, maintenance, inspections, and compliance',
    longDescription:
      'Full facility and building management for organizations with a dedicated facilities officer. Track maintenance schedules, inspections, building systems, rooms, utility accounts, capital projects, and compliance checklists across all stations and buildings.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'Building2',
    route: '/facilities',
    features: [
      'Facility and station management',
      'Maintenance work orders and scheduling',
      'Inspection tracking and compliance',
      'Building systems inventory',
      'Room and space management',
      'Capital project tracking',
    ],
    requiresSetup: false,
    setupDescription:
      'When disabled, a simplified Locations page provides basic station, address, and room data for events, forms, and QR check-in.',
  },
  {
    id: 'prospective-members',
    name: 'Prospective Members Pipeline',
    description: 'Applicant-to-member pipeline with configurable stages',
    longDescription:
      'Manage the full prospective member pipeline from application to membership conversion. Configure pipeline stages (form submission, document upload, election/vote, manual approval), track applicants through kanban or table views, and automatically convert successful applicants to administrative or probationary members.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'UserPlus',
    route: '/prospective-members',
    features: [
      'Configurable pipeline stages',
      'Kanban and table views',
      'Drag-and-drop stage management',
      'Document upload requirements',
      'Election/vote integration',
      'Automatic member conversion',
    ],
  },
  {
    id: 'public-portal',
    name: 'Public Portal',
    description: 'API portal for public data access and community outreach',
    longDescription:
      'Expose selected department data through a configurable public API portal. Manage API keys, control data whitelists, and monitor access logs.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'Globe',
    route: '/admin/public-portal',
    features: [
      'Public API portal configuration',
      'API key management',
      'Data whitelist controls',
      'Access logs and usage stats',
      'Rate limiting',
    ],
  },

  // ============================================
  // ADDITIONAL MODULES (Disabled by Default)
  // ============================================
  {
    id: 'events',
    name: 'Events',
    description: 'Event scheduling, RSVP tracking, and QR check-in',
    longDescription:
      'Create and manage department events with RSVP tracking, QR code check-in, and attendance reports. Supports both internal events and public event requests.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'CalendarDays',
    route: '/events',
    features: [
      'Event creation and scheduling',
      'RSVP management',
      'QR code check-in',
      'Attendance tracking',
      'Public event requests',
      'Recurring events',
    ],
  },
  {
    id: 'admin-hours',
    name: 'Admin Hours',
    description: 'Administrative hour tracking, clock-in/out, and reporting',
    longDescription:
      'Track administrative hours with QR-based clock-in/out, session management, and category-based reporting. Support for manual entry review and CSV exports.',
    category: 'recommended',
    enabled: true,
    canDisable: true,
    icon: 'Clock',
    route: '/admin-hours',
    features: [
      'QR-based clock-in/out',
      'Category management',
      'Pending entry review',
      'Session monitoring',
      'Summary reports and CSV export',
    ],
  },
  {
    id: 'communications',
    name: 'Communications',
    description: 'Email template management and notifications',
    longDescription:
      'Manage email templates for department communications. Customize templates, preview with live data, and manage notification settings.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'MessageSquare',
    route: '/communications/templates',
    features: [
      'Email template management',
      'Template preview with live data',
      'Member-specific previews',
      'CSS customization',
      'Department announcements',
      'Direct messaging',
      'Group discussions',
      'Emergency notifications',
      'Email integration',
      'In-app notifications',
    ],
  },
  {
    id: 'elections',
    name: 'Elections & Voting',
    description: 'Ballot creation, voting management, and election results',
    longDescription:
      'Run department elections with secure ballot creation, anonymous voting, and automated result tallying.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'Vote',
    route: '/elections',
    features: [
      'Ballot creation and management',
      'Anonymous voting',
      'Result tallying and reporting',
      'Election scheduling',
      'Public ballot voting via token',
    ],
  },
  {
    id: 'minutes',
    name: 'Meeting Minutes',
    description: 'Meeting minutes creation, approval, and archival',
    longDescription:
      'Create, review, and archive meeting minutes for department meetings. Support for approval workflows and historical records.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'ScrollText',
    route: '/minutes',
    features: ['Minutes creation and editing', 'Approval workflows', 'Historical archive', 'Action item tracking'],
  },
  {
    id: 'incidents',
    name: 'Incidents & Reports',
    description: 'Incident logging, run reports, and analytics',
    longDescription:
      'Document all department incidents and generate comprehensive reports. Track response times, incident types, and analyze department performance.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'FileText',
    route: '/incidents',
    features: [
      'Incident logging and documentation',
      'Run reports and fire reports',
      'Response time tracking',
      'Incident statistics and analytics',
      'NFIRS reporting',
      'Mutual aid tracking',
    ],
    comingSoon: true,
  },
  {
    id: 'hr-payroll',
    name: 'HR & Payroll',
    description: 'Time tracking, compensation, and benefits management',
    longDescription:
      'Manage HR functions for departments with paid staff. Track time, process payroll, manage benefits, and maintain personnel records.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'Briefcase',
    route: '/hr',
    features: [
      'Time and attendance tracking',
      'Payroll processing',
      'Benefits administration',
      'Leave management',
      'Performance reviews',
      'Personnel file management',
    ],
    requiresSetup: true,
    setupDescription: 'Requires payroll provider integration',
    comingSoon: true,
  },
  {
    id: 'grants',
    name: 'Grants & Fundraising',
    description: 'Grant tracking, fundraising campaigns, donor management, and compliance reporting',
    longDescription:
      'Comprehensive grant and fundraising management for fire departments. Track federal grant applications (AFG, SAFER, FP&S) through the full pipeline from research to closeout. Manage fundraising campaigns, donor relationships, and donations. Auto-generate compliance tasks and performance report schedules for awarded grants. Monitor budget expenditures and generate financial reports.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'DollarSign',
    route: '/grants',
    features: [
      'Grant application pipeline tracking',
      'Grant opportunity library with deadline alerts',
      'Budget and expenditure tracking per grant',
      'Compliance task auto-generation and follow-up',
      'Fundraising campaign management with progress tracking',
      'Donor CRM with giving history',
      'Donation recording and receipt tracking',
      'Pledge management',
      'Financial and compliance reporting',
      'Grant deadline reminders',
    ],
  },
  {
    id: 'history',
    name: 'History',
    description: 'The department archive: past members, the Honor Roll and a review list before anything goes public',
    longDescription:
      'Keep the department’s history in one place. Record everyone who served — with periods of service, the titles they held and family who served too — and honor those who died in the line of duty. Research details stay with the Historian; a clearance list lets the department review anything before it is published to the public.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'Landmark',
    route: '/history',
    features: [
      'Roster of past members, linked to their accounts where they have one',
      'Several periods of service per person, with titles from a managed list',
      'Honor Roll of line-of-duty deaths',
      'Family links shown from both sides',
      'Change history with minor and substantial edits',
      'Department clearance list before public publishing',
    ],
  },
  {
    id: 'links',
    name: 'Short Links',
    description: 'Short addresses on your own site for flyers and posts, with click counts and QR codes',
    longDescription:
      'Turn a long address into a short one on the department’s own site, for a flyer, a sign or a social post, and see how often it is used. Change where a link goes without reprinting it, switch it off, or let it expire. Clicks are counted without storing any visitor’s address, and nothing is sent to an outside link-shortening service.',
    category: 'optional',
    enabled: false,
    canDisable: true,
    icon: 'Link2',
    route: '/links',
    features: [
      'Short links on your own address, with a name you choose or a generated one',
      'Click counts by day, with where the clicks came from and on what device',
      'A QR code for every link, drawn in the browser',
      'Change the destination, switch a link off, or set an expiry',
      'CSV export of clicks',
      'No visitor address stored; click detail kept for 12 months',
    ],
  },
];
