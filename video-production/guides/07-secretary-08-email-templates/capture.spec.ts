import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 6 — "Email Templates: finding
 * things, signing them, and closing them", on a landscape tablet.
 *
 * The list holds all 101 shipped templates in their ten groups. A search
 * opens every group; Meetings & Minutes and Elections & Voting are opened.
 * Open Action Items Digest is switched off after the confirmation (asserted:
 * PUT {is_active: false}) and the Off filter lists it. Password Reset reads
 * Always sent, with its switch disabled.
 *
 * Minutes Ready for Review gets a closing line signed with
 * {{secretary_name}} / {{secretary_title}} from the officer palette. The
 * preview (asserted: the draft it was sent) shows the officeholder, the save
 * is asserted as one html_body PUT, and Send Test to Me as its POST. The
 * Officers tab shows the Secretary auto-detected from positions.
 *
 * Footers: the three seeded footers; Official notice drops its phone
 * (asserted: the whole library PUT); deleting Public is asked about and kept
 * (asserted: nothing sent). Back on the template, Closes with is set to
 * Official notice and the department identifier pair is inserted from
 * Available Variables (asserted: the PUT carries both). Event Reminder loads
 * its pre-redesign wording from Previous version (asserted: subject, HTML and
 * text equal the backup's restored_* fields); Reset is opened and cancelled.
 *
 * Every page GET this capture makes is answered here: templates, footers,
 * officers, backups, previews, users, the organization profile and the
 * email link-domain check. email_template.py and officer.py have no alias
 * generator, so every body is snake_case. The preview is the server's job;
 * the mock renders the shipped shell with DEFAULT_CSS's rules, substituting
 * the organization, the officeholders, the resolved footer and the sample
 * values, as the preview endpoint does.
 *
 * The Secretary position lacks settings.manage, which every endpoint here and
 * the route itself require, so the sign-in adds it to the position's own
 * permissions; the narration says who grants it. Names, addresses
 * (example.com, example.org, .invalid), phone numbers (555-01xx) and the FDID
 * are invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = '2026-03-02T15:00:00Z';
const REDESIGN = '2026-09-27T08:12:00Z';
/** Where every link in a preview points: FRONTEND_URL, never a real host. */
const LINK = 'https://logbook.oakville-fire.invalid';
const WEBSITE = 'https://www.oakvillefire.example.org';
const OFFICE_EMAIL = 'office@oakvillefire.example.org';
const PHONE = '(555) 555-0100';
const ADDRESS = '100 Main Street\nOakville, PA 17000';

/** DEFAULT_ROLES['secretary'] in app/core/permissions.py, plus the one Email Templates needs. */
const SECRETARY_PERMISSIONS = [
  'users.view',
  'users.create',
  'users.view_contact',
  'users.update_positions',
  'members.view',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'prospective_members.view_all',
  'members.assign_positions',
  'positions.view',
  'organization.view',
  'storefront.view',
  'storefront.order',
  'settings.view',
  'legal.propose',
  'settings.manage_contact_visibility',
  'meetings.view',
  'meetings.manage',
  'compliance.view',
  'compliance.manage',
  'training.view',
  'elections.view',
  'elections.manage',
  'events.view',
  'apparatus_events.signup',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'locations.view',
  'forms.view',
  'forms.manage',
  'minutes.view',
  'minutes.manage',
  'documents.view',
  'documents.manage',
  'apparatus.view',
  'facilities.view',
  'notifications.view',
  'reports.view',
  'reports.manage',
  'members.create',
];

// The shipped default of each template this capture opens: subject, HTML body, plain-text body.
const DEFAULT_BODIES: Record<string, [string, string, string]> = {
  minutes_circulated: [
    'Minutes for review \u2014 {{minutes_title}}',
    '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Minutes Ready for Review</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>The minutes of <strong>{{minutes_title}}</strong> are ready for your\n        review.</p>\n        <p>Read them in Minutes and use <em>Suggest a change</em> if something\n        is wrong or missing. The secretary will work in what is accepted before\n        the minutes are adopted.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{minutes_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Review the minutes</a></td></tr></table>\n        <p class="action-link">Or open this link: {{minutes_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
    'Minutes Ready for Review\n\nThe minutes of {{minutes_title}} are ready for your review.\n\nRead them in Minutes and use "Suggest a change" if something is wrong or\nmissing. The secretary will work in what is accepted before the minutes are\nadopted.\n\nReview the minutes: {{minutes_url}}\n\n{{footer_text}}',
  ],
  minutes_open_items_digest: [
    'Open action items \u2014 {{open_count}} to follow up',
    '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Open Action Items</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>{{summary}}</p>\n        {{open_items_html}}\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{action_items_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Open the action items</a></td></tr></table>\n        <p class="action-link">Or open this link: {{action_items_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
    'Open Action Items\n\n{{summary}}\n\n{{open_items_text}}\n\nOpen the action items: {{action_items_url}}\n\n{{footer_text}}',
  ],
  password_reset: [
    'Password Reset \u2014 {{organization_name}}',
    '<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Link expires in {{expiry_minutes}} min</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Reset your password</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{first_name}},</p>\n        <p>We received a request to reset your password for <strong>{{organization_name}}</strong>. This link expires in <strong>{{expiry_minutes}} minutes</strong>.</p>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{reset_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Reset Password</a></td></tr></table>\n        <p class="action-link">Or open this link: {{reset_url}}</p>\n    </div>\n    <div class="callout-neutral"><p class="callout-title-neutral">Didn\'t ask for this?</p><p class="callout-text-neutral">You can safely ignore this email. Your password will not be changed.</p></div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
    'Password Reset Request\n\nHello {{first_name}},\n\nWe received a request to reset your password for {{organization_name}}.\n\nClick the link below to set a new password. This link will expire in {{expiry_minutes}} minutes.\n\nReset your password: {{reset_url}}\n\nIf you did not request a password reset, you can safely ignore this email. Your password will not be changed.\n\n{{footer_text}}',
  ],
  event_reminder: [
    'Reminder: {{event_title}} \u2014 {{event_start}}',
    '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{event_start}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <table class="summary-row" role="presentation" cellpadding="0" cellspacing="0"><tr>\n            <td class="summary-lead"><table class="tile-date" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="tile-date-month" style="background-color: {{header_accent}};">{{event_month}}</td></tr><tr><td class="tile-date-day">{{event_day}}</td></tr></table></td>\n            <td class="summary-text">\n            <h1>{{event_title}}</h1>\n            <p>{{event_start}}</p>\n            </td>\n        </tr></table>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{recipient_name}}, this is a reminder about an upcoming event.</p>\n        <table class="facts" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact" width="50%"><p class="fact-label">Start</p><p class="fact-value">{{event_start}}</p></td><td class="fact" width="50%"><p class="fact-label">End</p><p class="fact-value">{{event_end}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Location</p><p class="fact-value">{{location_name}}<br/>{{location_details}}</p></td></tr>\n            <tr><td class="fact" colspan="2"><p class="fact-label">Type</p><p class="fact-value">{{event_type}}</p></td></tr>\n        </table>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{event_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">View Event</a></td></tr></table>\n        <p class="action-link">Or open this link: {{event_url}}</p>\n    </div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
    'Event Reminder\n\nHello {{recipient_name}},\n\nThis is a reminder about an upcoming event:\n\nEvent: {{event_title}}\nType: {{event_type}}\nStart: {{event_start}}\nEnd: {{event_end}}\nLocation: {{location_name}}\n{{location_details}}\n\nView event: {{event_url}}\n\n{{footer_text}}',
  ],
  welcome: [
    'Welcome to {{organization_name}} \u2014 Your Account is Ready',
    '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#eef0f3;">{{username}}&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;&#847;&zwnj;&nbsp;&#8199;&shy;</div>\n<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->\n<div class="container">\n    <div class="masthead">\n        {{organization_logo_block}}\n        <p>{{organization_name}}</p>\n    </div>\n    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td><td class="tab-note">Welcome aboard</td></tr></table>\n    <div class="summary" style="background-color: {{chip_tint}};">\n        <h1>Your account is ready</h1>\n    </div>\n    <div class="{{content_class}}">\n        <p>Hello {{first_name}},</p>\n        <p>Your account has been created for <strong>{{organization_name}}</strong>. You can now log in and access the system.</p>\n        <table class="facts-panel" role="presentation" cellpadding="0" cellspacing="0">\n            <tr><td class="fact-boxed" colspan="2"><p class="fact-label">Username</p><p class="fact-mono">{{username}}</p></td></tr>\n            <tr><td class="fact-boxed" colspan="2"><p class="fact-label">Temporary password</p><p class="fact-mono">{{temp_password}}</p></td></tr>\n        </table>\n        <table class="cta" role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta-cell" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><a href="{{login_url}}" class="cta-link" style="border: 1px solid {{header_accent}};">Log In Now</a></td></tr></table>\n        <p class="action-link">Or open this link: {{login_url}}</p>\n    </div>\n    <div class="callout-warning"><p class="callout-title-warning">Change your password</p><p class="callout-text-warning">For security, please set a new password after your first login.</p></div>\n    {{footer_html}}\n</div>\n<!--[if mso]></td></tr></table><![endif]-->',
    'Welcome to {{organization_name}}\n\nHello {{first_name}},\n\nYour account has been created for {{organization_name}}. You can now log in and access the system.\n\nUsername: {{username}}\nTemporary Password: {{temp_password}}\n\nFor security, please change your password after your first login.\n\nLog in at: {{login_url}}\n\n{{footer_text}}',
  ],
};

/** GLOBAL_VARIABLES: offered by every template, ahead of its own. */
const GLOBAL_VARIABLES = [
  { name: 'organization_name', description: 'Organization name' },
  { name: 'organization_description', description: "The department's description, from Organization Settings" },
  { name: 'organization_type_label', description: 'Fire Department, EMS, or Fire & EMS' },
  { name: 'organization_logo', description: 'Organization logo URL (use in an <img> tag)' },
  { name: 'organization_mailing_address', description: 'Full mailing address (multi-line)' },
  { name: 'organization_physical_address', description: 'Full physical/station address (multi-line)' },
  { name: 'organization_phone', description: 'Organization phone number' },
  { name: 'organization_fax', description: 'Organization fax number' },
  { name: 'organization_email', description: 'Organization email address' },
  { name: 'organization_website', description: 'Organization website URL' },
  { name: 'organization_county', description: 'County the department serves' },
  { name: 'organization_founded_year', description: "Year founded, e.g. for a 'Serving since 1923' line" },
  {
    name: 'organization_tax_id',
    description: 'EIN. A 501(c)(3) asking for money is expected to state this on the message that asks.',
  },
  {
    name: 'organization_identifier',
    description:
      'Whichever of FDID / state ID / department ID the department nominated as its own in Organization Settings',
  },
  {
    name: 'organization_identifier_label',
    description: 'What that identifier is called — FDID, State ID, Department ID',
  },
  { name: 'organization_fdid', description: 'Fire Department ID (NFIRS)' },
  { name: 'organization_state_id', description: 'State license or certification number' },
  { name: 'organization_department_id', description: 'Internal department ID' },
  { name: 'login_url', description: 'URL to the application login page' },
  {
    name: 'footer_html',
    description:
      'The closing block, from the footer this template is set to use. Edit the wording once under Footers instead of in every template.',
  },
  { name: 'footer_text', description: 'Plain-text version of the footer block' },
];

/** TEMPLATE_VARIABLES for the templates this capture opens. */
const TYPE_VARIABLES: Record<string, { name: string; description: string }[]> = {
  minutes_circulated: [
    { name: 'minutes_title', description: "The minutes' title" },
    { name: 'minutes_url', description: 'Link to the minutes' },
  ],
  minutes_open_items_digest: [
    { name: 'open_count', description: 'How many items are open' },
    {
      name: 'summary',
      description: 'One sentence: "12 action item(s) from adopted minutes are still open, 3 of them overdue."',
    },
    { name: 'open_items_html', description: 'A table of open items with owner and due date, overdue first' },
    { name: 'open_items_text', description: 'The same list as plain text, for the text version' },
    { name: 'action_items_url', description: 'Link to the action items page' },
  ],
  password_reset: [
    { name: 'first_name', description: "Recipient's first name (preferred name if set)" },
    { name: 'reset_url', description: 'Password reset link' },
    { name: 'expiry_minutes', description: 'Minutes until link expires' },
  ],
  event_reminder: [
    { name: 'recipient_name', description: "Recipient's display name" },
    { name: 'event_title', description: 'Title of the event' },
    { name: 'event_type', description: 'Type of event (e.g. Business Meeting)' },
    { name: 'event_start', description: 'Event start date and time' },
    { name: 'event_end', description: 'Event end time' },
    { name: 'event_month', description: 'Month of the start, e.g. Oct' },
    { name: 'event_day', description: 'Day of the month of the start, e.g. 14' },
    { name: 'location_name', description: 'Event location name' },
    { name: 'location_details', description: 'Additional location details' },
    { name: 'event_url', description: 'Link to view the event' },
  ],
  welcome: [
    { name: 'first_name', description: "Recipient's first name (preferred name if set)" },
    { name: 'last_name', description: "Recipient's last name" },
    { name: 'full_name', description: "Recipient's full name (preferred name if set)" },
    { name: 'username', description: 'Login username' },
    { name: 'temp_password', description: 'Temporary password' },
  ],
};

// [template_type, name, footer_key, header_accent, status_chip, layout] for all 101 defaults.
const DEFS: [string, string, string, string, string, string][] = [
  ['welcome', 'Welcome Email', '', '#047857', 'Account ready', 'notice'],
  ['password_reset', 'Password Reset', '', '#334155', 'Security', 'notice'],
  ['event_cancellation', 'Event Cancellation', '', '#1d4ed8', 'Cancelled', 'notice'],
  ['event_reminder', 'Event Reminder', '', '#1d4ed8', 'Reminder', 'notice'],
  ['event_waitlist_promotion', 'Off the Waitlist', '', '#1d4ed8', 'Confirmed', 'notice'],
  ['series_end_reminder', 'Series End Reminder', '', '#1d4ed8', 'Ending soon', 'notice'],
  ['training_approval', 'Training Approval Request', '', '#b45309', 'Approval needed', 'notice'],
  ['ballot_notification', 'Ballot Notification', '', '#4338ca', 'Ballot open', 'notice'],
  ['election_report', 'Election Report', 'official', '#4338ca', 'Official report', 'digest'],
  ['ballot_eligibility_summary', 'Ballot Eligibility Summary', 'official', '#4338ca', 'Eligibility summary', 'digest'],
  ['member_dropped', 'Member Dropped — Property Return Notice', 'official', '#b91c1c', 'Property return', 'notice'],
  ['inventory_change', 'Inventory Change Confirmation', '', '#b91c1c', 'Property update', 'notice'],
  ['cert_expiration', 'Certification Expiration Alert', '', '#b45309', 'Action required', 'notice'],
  ['post_event_validation', 'Post-Event Attendance Validation', '', '#1d4ed8', 'Action required', 'notice'],
  ['post_shift_validation', 'Post-Shift Attendance Validation', '', '#047857', 'Action required', 'notice'],
  ['property_return_reminder', 'Property Return Reminder', 'official', '#b91c1c', 'Reminder', 'notice'],
  ['inactivity_warning', 'Prospect Inactivity Warning', '', '#b45309', 'Needs attention', 'notice'],
  ['election_rollback', 'Election Rollback Alert', '', '#4338ca', 'Rolled back', 'notice'],
  ['election_deleted', 'Election Deleted Alert', 'official', '#4338ca', 'Deleted', 'notice'],
  ['member_archived', 'Member Archived Notification', '', '#b91c1c', 'Member archived', 'notice'],
  ['event_request_status', 'Event Request Status Update', 'public', '#1d4ed8', 'Request update', 'notice'],
  ['it_password_notification', 'IT Password Reset Notice', '', '#334155', 'Security', 'notice'],
  ['duplicate_application', 'Duplicate Application Notice', 'public', '#b91c1c', 'Already on file', 'notice'],
  ['application_withdrawn', 'Application Withdrawn', 'public', '#334155', 'Withdrawn', 'notice'],
  ['application_step_completed', 'Application Step Completed', 'public', '#1d4ed8', 'Application update', 'notice'],
  ['application_going_inactive', 'Application Going Inactive', 'public', '#b45309', 'Application update', 'notice'],
  ['application_status_link', 'Application Status Link', 'public', '#1d4ed8', 'Application update', 'notice'],
  ['application_follow_up_form', 'Application Follow-up Form', 'public', '#1d4ed8', 'Application update', 'notice'],
  [
    'application_contact_changed',
    'Application Contact Details Changed',
    'public',
    '#b45309',
    'Application update',
    'notice',
  ],
  [
    'application_follow_up_reminder',
    'Application Follow-up Form Reminder',
    'public',
    '#1d4ed8',
    'Application update',
    'notice',
  ],
  [
    'application_follow_up_submitted',
    'Application Follow-up Form Submitted',
    '',
    '#1d4ed8',
    'Membership pipeline',
    'notice',
  ],
  ['application_assigned', 'Applicant Assigned', '', '#1d4ed8', 'Membership pipeline', 'notice'],
  ['application_needs_attention', 'Applicant Needs Your Attention', '', '#1d4ed8', 'Membership pipeline', 'notice'],
  ['application_interview_requested', 'Interview Requested', '', '#1d4ed8', 'Membership pipeline', 'notice'],
  ['shift_evaluation_preceptor_link', 'Shift Evaluation Preceptor Link', '', '#1d4ed8', 'Training', 'notice'],
  ['suggestion_submitted', 'Suggestion Submitted', '', '#1d4ed8', 'Suggestion box', 'notice'],
  ['equipment_request_update', 'Equipment Request Update', '', '#1d4ed8', 'Equipment request', 'notice'],
  ['external_course_match', 'New Course Version to Map', '', '#1d4ed8', 'Training', 'notice'],
  ['training_record_voided', 'Training Record Voided', '', '#b45309', 'Training', 'notice'],
  ['training_record_changed', 'Training Record Updated', '', '#1d4ed8', 'Training', 'notice'],
  ['shift_assignment', 'Shift Assignment', '', '#047857', 'Assignment', 'notice'],
  ['shift_decline', 'Shift Coverage Needed', '', '#b45309', 'Coverage needed', 'notice'],
  ['shift_reminder', 'Shift Reminder', '', '#047857', 'Shift briefing', 'notice'],
  ['storefront_order_confirmation', 'Store — Order Confirmation', '', '#6d28d9', 'Receipt', 'receipt'],
  ['storefront_new_order_admin', 'Store — New Order Alert', '', '#6d28d9', 'New order', 'notice'],
  ['storefront_order_update', 'Store — Order Status Change', '', '#6d28d9', 'Update', 'notice'],
  ['storefront_order_cancelled', 'Store — Order Cancelled', '', '#b91c1c', 'Cancelled', 'notice'],
  ['storefront_payment_reminder', 'Store — Payment Reminder', '', '#b45309', 'Payment reminder', 'receipt'],
  ['storefront_payment_received', 'Store — Payment Receipt', '', '#047857', 'Payment received', 'notice'],
  ['storefront_window_open', 'Store — Ordering Is Open', '', '#047857', 'Now open', 'notice'],
  ['storefront_window_closing', 'Store — Last Call', '', '#b45309', 'Last call', 'notice'],
  ['storefront_window_closed', 'Store — Ordering Has Closed', '', '#6d28d9', 'Closed', 'notice'],
  [
    'storefront_vendor_order_placed',
    'Store — Order Placed With the Vendor',
    '',
    '#6d28d9',
    'With the vendor',
    'notice',
  ],
  ['evaluation_step_waiting', 'Evaluation Waiting on You', '', '#1d4ed8', 'Performance evaluation', 'notice'],
  ['evaluation_deadline_reminder', 'Evaluation Step Due Soon', '', '#b45309', 'Performance evaluation', 'notice'],
  ['evaluation_overdue', 'Evaluation Step Overdue', '', '#b91c1c', 'Performance evaluation', 'notice'],
  ['evaluation_finalized', 'Evaluation Finalized', '', '#047857', 'Performance evaluation', 'notice'],
  ['evaluation_amended', 'Evaluation Amended', '', '#b45309', 'Performance evaluation', 'notice'],
  ['evaluation_response', 'Evaluation Response', '', '#1d4ed8', 'Performance evaluation', 'notice'],
  ['evaluation_deleted', 'Evaluation Deleted', '', '#334155', 'Performance evaluation', 'notice'],
  ['session_waiver_requested', 'Training Waiver Requested', '', '#1d4ed8', 'Meeting waiver', 'notice'],
  ['session_waiver_decided', 'Training Waiver Decided', '', '#334155', 'Meeting waiver', 'notice'],
  ['session_waiver_withdrawn', 'Training Waiver Withdrawn', '', '#b45309', 'Meeting waiver', 'notice'],
  ['meeting_waiver_requested', 'Meeting Waiver Requested', '', '#1d4ed8', 'Meeting waiver', 'notice'],
  ['meeting_waiver_decided', 'Meeting Waiver Decided', '', '#334155', 'Meeting waiver', 'notice'],
  ['meeting_waiver_withdrawn', 'Meeting Waiver Withdrawn', '', '#b45309', 'Meeting waiver', 'notice'],
  ['election_nominations_open', 'Nominations Open', '', '#4338ca', 'Nominations open', 'notice'],
  ['election_nominated', "You've Been Nominated", '', '#4338ca', 'Election', 'notice'],
  ['election_nomination_accepted_for_you', 'Nomination Accepted for You', '', '#4338ca', 'Election', 'notice'],
  ['election_proxy_authorized', 'Proxy Authorized', '', '#b45309', 'Election', 'notice'],
  ['pre_meeting_package', 'Pre-Meeting Package', '', '#4338ca', 'Election', 'notice'],
  ['minutes_circulated', 'Minutes Ready for Review', '', '#4338ca', 'Meeting minutes', 'notice'],
  ['minutes_action_items', 'Action Items Assigned', '', '#4338ca', 'Meeting minutes', 'notice'],
  ['minutes_action_item_reminder', 'Action Item Reminder (Minutes)', '', '#4338ca', 'Meetings', 'notice'],
  ['minutes_open_items_digest', 'Open Action Items Digest', '', '#4338ca', 'Meeting minutes', 'notice'],
  ['meeting_action_item_reminder', 'Action Item Reminder (Meetings)', '', '#4338ca', 'Meetings', 'notice'],
  ['leave_of_absence_notice', 'Leave of Absence Notice', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_ending_reminder', 'Leave Ending Reminder', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_ending_officer_notice', 'Leave Ending (Officers)', '', '#334155', 'Leave of absence', 'notice'],
  ['open_ended_leave_digest', 'Open-Ended Leave Digest', '', '#b45309', 'Leave of absence', 'notice'],
  ['leave_request_submitted', 'Leave Request Submitted', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_request_denied', 'Leave Request Denied', '', '#334155', 'Leave of absence', 'notice'],
  ['leave_request_for_member', 'Leave Request: Answer Needed', '', '#b45309', 'Leave of absence', 'notice'],
  ['leave_request_update', 'Leave Request Updated', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_request_reminder', 'Leave Request Reminder', '', '#b45309', 'Leave of absence', 'notice'],
  ['leave_request_escalation', 'Leave Request Escalation', '', '#b45309', 'Leave of absence', 'notice'],
  ['leave_ended_early', 'Leave Ended Early', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_cover_named', 'Leave Cover: Stand-in Named', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_cover_cleared', 'Leave Cover: Cleared', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['leave_cover_ended', 'Leave Cover: Ended', '', '#1d4ed8', 'Leave of absence', 'notice'],
  ['guest_headcount_reminder', 'Guest Headcount Reminder', '', '#1d4ed8', 'Community outreach', 'notice'],
  ['outreach_feedback_received', 'Requester Feedback Received', '', '#1d4ed8', 'Community outreach', 'notice'],
  ['outreach_feedback_reminder', 'Requester Feedback Reminder', 'public', '#1d4ed8', 'Request update', 'notice'],
  ['training_approval_reminder', 'Training Approval Reminder', '', '#b45309', 'Training sign-off', 'notice'],
  ['program_requirement_reopened', 'Program Requirement Reopened', '', '#b45309', 'Training programs', 'notice'],
  ['screening_scheduled', 'Medical Screening Scheduled', '', '#1d4ed8', 'Medical screening', 'notice'],
  [
    'screening_appointment_reminder',
    'Medical Screening Appointment Reminder',
    '',
    '#1d4ed8',
    'Medical screening',
    'notice',
  ],
  ['screening_appointment_day_of', 'Medical Screening Day-Of Reminder', '', '#1d4ed8', 'Medical screening', 'notice'],
  ['screening_expiry_reminder', 'Medical Screening Due Reminder', '', '#b45309', 'Medical screening', 'notice'],
  [
    'application_recruitment_paused',
    'Application Received While Recruitment Is Paused',
    'public',
    '#334155',
    'Recruitment paused',
    'notice',
  ],
  ['application_recruitment_reopened', 'Recruitment Re-opened', 'public', '#047857', 'Recruitment open', 'notice'],
];

const EMAIL_CSS = [
  "body { margin: 0; padding: 0; background-color: #eef0f3; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 16px; line-height: 1.6; color: #334155; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; -webkit-font-smoothing: antialiased; }",
  '.container { max-width: 600px; margin: 0 auto; padding: 24px 16px 24px 16px; }',
  '.masthead p { margin: 8px 0 0 0; font-size: 14px; line-height: 1.35; font-weight: 700; color: #0f172a; }',
  '.masthead { text-align: center; padding: 0 0 16px 0; }',
  '.tab-label { padding: 11px 0 11px 24px; font-size: 12px; line-height: 1.2; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #ffffff; text-align: left; }',
  '.tab-note { padding: 11px 24px 11px 12px; font-size: 13px; line-height: 1.2; font-weight: 600; color: #ffffff; text-align: right; }',
  '.tab { width: 100%; border-collapse: collapse; border-radius: 12px 12px 0 0; }',
  '.tile-date-month { padding: 4px 0; text-align: center; font-size: 11px; line-height: 1.2; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #ffffff; border-radius: 8px 8px 0 0; }',
  '.tile-date-day { padding: 6px 0 8px 0; text-align: center; font-size: 30px; line-height: 1; font-weight: 800; color: #0f172a; }',
  '.tile-date { width: 72px; border-collapse: separate; background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; }',
  '.summary-lead { width: 72px; padding: 0 18px 0 0; vertical-align: top; }',
  '.summary-text { vertical-align: top; }',
  '.summary-row { width: 100%; border-collapse: collapse; }',
  '.summary h1 { margin: 0; font-size: 24px; line-height: 1.25; font-weight: 700; letter-spacing: -0.01em; color: #0f172a; }',
  '.summary p { margin: 6px 0 0 0; font-size: 16px; line-height: 1.4; font-weight: 600; color: #334155; }',
  '.summary { padding: 20px 24px 22px 24px; }',
  '.fact-label { margin: 0 0 3px 0; font-size: 12px; line-height: 1.3; font-weight: 600; color: #4b5563; }',
  '.fact-value { margin: 0; font-size: 16px; line-height: 1.4; font-weight: 600; color: #0f172a; }',
  '.fact { padding: 0 16px 16px 0; vertical-align: top; text-align: left; color: #0f172a; background-color: transparent; border-bottom: none; }',
  '.facts { width: 100%; border-collapse: collapse; margin: 0 0 6px 0; font-size: 16px; background-color: transparent; border-radius: 0; }',
  '.cta-link { display: block; padding: 15px 12px; font-size: 16px; line-height: 1.2; font-weight: 700; color: #ffffff; text-decoration: none; text-align: center; border-radius: 8px; }',
  '.cta-cell { padding: 0; border-radius: 8px; border-bottom: none; color: #ffffff; text-align: center; }',
  '.cta { width: 100%; border-collapse: separate; margin: 24px 0 0 0; font-size: 16px; }',
  '.action-link { margin: 12px 0 18px 0; font-size: 12px; line-height: 1.5; color: #4b5563; text-align: left; word-break: break-all; }',
  '.content p { margin: 0 0 18px 0; font-size: 16px; line-height: 1.6; color: #334155; }',
  '.content-digest p { margin: 0 0 18px 0; font-size: 16px; line-height: 1.6; color: #334155; }',
  '.content th { padding: 10px 12px; background-color: #f8fafc; color: #475569; font-size: 12px; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; text-align: left; }',
  '.content td { padding: 12px; border-bottom: 1px solid #f1f5f9; color: #0f172a; }',
  '.content table { width: 100%; border-collapse: collapse; margin: 0 0 22px 0; font-size: 14px; }',
  '.content-digest { background-color: #ffffff; border: none; border-radius: 0 0 12px 12px; padding: 22px 24px 24px 24px; }',
  '.content { background-color: #ffffff; border: none; border-radius: 0 0 12px 12px; padding: 22px 24px 24px 24px; }',
  '.callout-title-neutral { margin: 0 0 2px 0; font-size: 15px; line-height: 1.4; font-weight: 700; color: #0f172a; }',
  '.callout-text-neutral { margin: 0; font-size: 15px; line-height: 1.5; font-weight: 400; color: #334155; }',
  '.callout-neutral { background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 24px; margin: 12px 0 0 0; }',
  '.footer p { margin: 0 0 6px 0; font-size: 12px; line-height: 1.6; color: #4b5563; }',
  '.footer { padding: 18px 8px 4px 8px; text-align: center; font-size: 12px; line-height: 1.6; color: #4b5563; }',
  '.muted { font-size: 11px; line-height: 1.6; color: #4b5563; }',
].join('\n');

// ── Templates ────────────────────────────────────────────────────────────────

/** ALWAYS_SENT_TYPES: their switch is disabled and the editor says why. */
const ALWAYS_SENT = new Set([
  'password_reset',
  'it_password_notification',
  'welcome',
  'ballot_notification',
  'application_status_link',
  'application_follow_up_form',
  'application_contact_changed',
]);
/** RECIPIENT_ONLY_TYPES: never copied to anyone. */
const NEVER_COPIED = new Set([
  'screening_appointment_reminder',
  'screening_appointment_day_of',
  'screening_expiry_reminder',
  'screening_scheduled',
]);

const SENT: Record<string, number> = {
  welcome: 17,
  password_reset: 52,
  event_reminder: 388,
  event_cancellation: 6,
  shift_reminder: 1204,
  shift_assignment: 311,
  cert_expiration: 41,
  ballot_notification: 64,
  election_nominations_open: 2,
  minutes_circulated: 11,
  minutes_action_items: 23,
  minutes_action_item_reminder: 37,
  minutes_open_items_digest: 46,
  inactivity_warning: 9,
  storefront_order_confirmation: 58,
};

const DESCRIPTIONS: Record<string, string> = {
  welcome: 'Sent to a new member with their username and temporary password.',
  password_reset: 'Sent when a member asks to reset their password.',
  event_reminder: 'Sent ahead of an event to the members expected at it.',
  minutes_circulated:
    'Sent to the department when minutes are circulated for review. Never sent for executive-session minutes.',
  minutes_open_items_digest:
    'The weekly list of open action items and who owns them, sent to the members who manage minutes.',
};

/** A generic body in the shipped shell, for the templates this capture never opens. */
function shell(title: string, lead: string) {
  return [
    '<div class="container">',
    '    <div class="masthead">',
    '        {{organization_logo_block}}',
    '        <p>{{organization_name}}</p>',
    '    </div>',
    '    <table class="tab" role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="{{header_accent}}" style="background-color: {{header_accent}};"><tr><td class="tab-label">{{status_chip}}</td></tr></table>',
    '    <div class="summary" style="background-color: {{chip_tint}};">',
    `        <h1>${title}</h1>`,
    '    </div>',
    '    <div class="{{content_class}}">',
    `        <p>${lead}</p>`,
    '    </div>',
    '    {{footer_html}}',
    '</div>',
  ].join('\n');
}

type Template = ReturnType<typeof template>;

function template([type, name, footer, accent, chip, layout]: [string, string, string, string, string, string]) {
  const [subject, html, text] = DEFAULT_BODIES[type] ?? [
    name,
    shell(name, `A notice from {{organization_name}}.`),
    `${name}\n\nA notice from {{organization_name}}.`,
  ];
  return {
    id: `tpl-${type}`,
    organization_id: ORG,
    template_type: type,
    name,
    description: DESCRIPTIONS[type] ?? null,
    subject,
    html_body: html,
    text_body: text as string | null,
    css_styles: null,
    footer_key: (footer || null) as string | null,
    header_accent: accent,
    status_chip: chip,
    layout,
    allow_attachments: false,
    is_active: true,
    default_cc: [] as string[],
    default_bcc: [] as string[],
    default_cc_position_ids: [] as string[],
    available_variables: [...GLOBAL_VARIABLES, ...(TYPE_VARIABLES[type] ?? [])],
    // Every template was reset to the redesign at upgrade, so none differs
    // from its shipped default until somebody edits it again.
    is_customized: false,
    sent_count: SENT[type] ?? 0,
    always_sent: ALWAYS_SENT.has(type),
    never_copied: NEVER_COPIED.has(type),
    created_at: STAMP,
    updated_at: REDESIGN,
    created_by: null as string | null,
    updated_by: null as string | null,
    attachments: [] as unknown[],
  };
}

const templates = DEFS.map(template);
const byType = (type: string): Template => {
  const found = templates.find((t) => t.template_type === type);
  if (!found) throw new Error(`no template ${type}`);
  return found;
};

const MINUTES = byType('minutes_circulated');
const DIGEST = byType('minutes_open_items_digest');
const REMINDER = byType('event_reminder');

/** Where the signature goes: the end of the message card, before the footer. */
const CARD_END = '\n    </div>\n    {{footer_html}}';
const SIGNATURE = '\n        <p>Regards,<br />{{secretary_name}}<br />{{secretary_title}}</p>';
const SIGNED = MINUTES.html_body.replace(CARD_END, SIGNATURE + CARD_END);
const IDENTIFIED = SIGNED.replace(
  `{{secretary_title}}</p>${CARD_END}`,
  `{{secretary_title}}<br />{{organization_identifier_label}} {{organization_identifier}}</p>${CARD_END}`
);

// ── The Previous version of Event Reminder ───────────────────────────────────

const OLD_SUBJECT = "Don't forget: {{event_title}} on {{event_start}}";
const OLD_LEAD =
  '<p>Hi {{recipient_name}}, a reminder that <strong>{{event_title}}</strong> is coming up. Doors open fifteen minutes early, and if you cannot make it, let your officer know.</p>';
const OLD_TEXT = [
  'Hi {{recipient_name}},',
  '',
  'A reminder that {{event_title}} is coming up on {{event_start}} at {{location_name}}.',
  'Doors open fifteen minutes early, and if you cannot make it, let your officer know.',
  '',
  '{{event_url}}',
].join('\n');
const BACKUP = {
  id: 'bak-event-reminder',
  template_id: REMINDER.id,
  reason: '15c5bc7700aa',
  created_at: REDESIGN,
  // The department's own pre-redesign template, as it was stored.
  subject: OLD_SUBJECT,
  html_body: `<div class="container"><div class="header"><h1>{{event_title}}</h1></div><div class="content">${OLD_LEAD}<p><a href="{{event_url}}" class="button">View Event</a></p></div></div>`,
  text_body: OLD_TEXT,
  // That wording carried into the shipped shell.
  restored_subject: OLD_SUBJECT,
  restored_html_body: REMINDER.html_body.replace(
    '<p>Hello {{recipient_name}}, this is a reminder about an upcoming event.</p>',
    OLD_LEAD
  ),
  restored_text_body: OLD_TEXT,
};

// ── Footers ──────────────────────────────────────────────────────────────────

interface Footer {
  key: string;
  name: string;
  description: string;
  lines: string[];
  show_contact: boolean;
  show_phone: boolean;
  show_email: boolean;
  show_website: boolean;
  show_mailing_address: boolean;
}

/** DEFAULT_FOOTERS in app/services/email_footers.py. */
const FOOTERS: Footer[] = [
  {
    key: 'internal',
    name: 'Internal — members',
    description: 'Routine automated mail to members. The default.',
    lines: ['This is an automated message from {{organization_name}}.'],
    show_contact: true,
    show_phone: true,
    show_email: true,
    show_website: true,
    show_mailing_address: false,
  },
  {
    key: 'public',
    name: 'Public — outside the department',
    description:
      'Mail to people who are not members: event requesters, applicants. Invites a reply and carries the mailing address.',
    lines: ['Sent by {{organization_name}}.', 'Replies to this message reach the department office.'],
    show_contact: true,
    show_phone: true,
    show_email: true,
    show_website: true,
    show_mailing_address: true,
  },
  {
    key: 'official',
    name: 'Official notice — on the record',
    description: "Notices that form part of a member's record: separations, property return, election results.",
    lines: [
      'This is an official department notice from {{organization_name}}.',
      'Please retain this notice for your records.',
    ],
    show_contact: true,
    show_phone: true,
    show_email: true,
    show_website: true,
    show_mailing_address: true,
  },
];
const library = { default_key: 'internal', footers: FOOTERS.map((f) => ({ ...f })) };

/** The footer variables: GLOBAL_VARIABLES named in FOOTER_VARIABLE_NAMES. */
const FOOTER_VARIABLES = GLOBAL_VARIABLES.filter(
  (v) => !['organization_logo', 'footer_html', 'footer_text'].includes(v.name)
);

function footerLibrary() {
  // A template with no footer of its own counts toward the default.
  const usage: Record<string, number> = Object.fromEntries(library.footers.map((f) => [f.key, 0]));
  for (const t of templates) {
    const key = t.footer_key && t.footer_key in usage ? t.footer_key : library.default_key;
    usage[key] = (usage[key] ?? 0) + 1;
  }
  return {
    default_key: library.default_key,
    footers: library.footers,
    variables: FOOTER_VARIABLES,
    usage,
    contact_details: { phone: PHONE, email: OFFICE_EMAIL, website: WEBSITE, mailing_address: ADDRESS },
  };
}

// ── Members and officers ─────────────────────────────────────────────────────

function member(n: number, id: string, first: string, last: string, rank: string) {
  return {
    id,
    organization_id: ORG,
    username: `${first}_${last}`.toLowerCase(),
    email: `${first}.${last}@example.com`.toLowerCase(),
    first_name: first,
    middle_name: null,
    last_name: last,
    preferred_name: null,
    full_name: `${first} ${last}`,
    display_name: `${first} ${last}`,
    membership_number: `OFD-${String(140 + n).padStart(4, '0')}`,
    phone: `555-01${String(10 + n).padStart(2, '0')}`,
    mobile: null,
    photo_url: null,
    status: 'active',
    membership_type: 'active',
    member_class: 'operational',
    member_status: 'regular',
    compliance_exempt: false,
    hire_date: '2015-04-06',
    rank,
    station: n % 2 ? 'Station 1' : 'Station 2',
    platoon: null,
  };
}

const roster = [
  member(0, ME, 'Alex', 'Tester', 'firefighter'),
  member(1, 'u-morgan', 'Pat', 'Morgan', 'fire_chief'),
  member(2, 'u-smith', 'Dana', 'Smith', 'captain'),
  member(3, 'u-patel', 'Chris', 'Patel', 'lieutenant'),
  member(4, 'u-shah', 'Riya', 'Shah', 'lieutenant'),
  member(5, 'u-lee', 'Morgan', 'Lee', 'firefighter'),
  member(6, 'u-brooks', 'Taylor', 'Brooks', 'firefighter'),
];
const memberById = (id: string) => roster.find((m) => m.id === id);

/** OFFICE_CATALOG in app/core/constants.py, in its order. */
const CATALOG: [string, string, string, string[], string | null][] = [
  ['chief', 'Chief', 'operational', ['fire_chief', 'chief'], 'u-morgan'],
  ['deputy_chief', 'Deputy Chief', 'operational', ['deputy_chief'], null],
  ['assistant_chief', 'Assistant Chief', 'operational', ['assistant_chief'], null],
  ['safety_officer', 'Safety Officer', 'operational', ['safety_officer'], null],
  ['training_officer', 'Training Officer', 'operational', ['training_officer'], 'u-shah'],
  ['president', 'President', 'administrative', ['president'], 'u-smith'],
  ['vice_president', 'Vice President', 'administrative', ['vice_president'], null],
  ['secretary', 'Secretary', 'administrative', ['secretary'], ME],
  ['assistant_secretary', 'Assistant Secretary', 'administrative', ['assistant_secretary'], null],
  ['treasurer', 'Treasurer', 'administrative', ['treasurer'], 'u-patel'],
  ['quartermaster', 'Quartermaster', 'administrative', ['quartermaster'], null],
  ['compliance_officer', 'Compliance Officer', 'administrative', ['compliance_officer'], null],
  ['ems_supply_officer', 'EMS Supply Officer', 'operational', ['ems_supply_officer'], null],
];

// Every holder is matched from the position they carry ("auto"); nobody has
// been pinned on the Officers tab. A vacant office still reports its title.
const OFFICES = CATALOG.map(([key, label, category, slugs, holderId]) => {
  const holder = holderId ? memberById(holderId) : undefined;
  return {
    office_key: key,
    label,
    category,
    default_title: label,
    position_slugs: slugs,
    user_id: holder?.id ?? null,
    name: holder?.full_name ?? '',
    title: label,
    email: holder?.email ?? '',
    phone: holder?.phone ?? '',
    source: holder ? 'auto' : 'unset',
    override_name: null,
    override_title: null,
    override_email: null,
    override_phone: null,
    auto_candidates: holder ? [{ id: holder.id, name: holder.full_name }] : [],
  };
});
const OFFICER_VARIABLES = CATALOG.flatMap(([key, label]) => [
  { name: `${key}_name`, description: `Full name of the current ${label}` },
  { name: `${key}_title`, description: `Signature title for the ${label}` },
  { name: `${key}_email`, description: `Email address of the current ${label}` },
  { name: `${key}_phone`, description: `Phone number of the current ${label}` },
]);

// ── Preview rendering ────────────────────────────────────────────────────────

const ORG_CONTEXT: Record<string, string> = {
  organization_name: 'Oakville Fire Department',
  organization_description: 'Serving Oakville and the surrounding county since 1923.',
  organization_type_label: 'Fire & EMS',
  organization_logo: '',
  organization_mailing_address: ADDRESS,
  organization_physical_address: ADDRESS,
  organization_phone: PHONE,
  organization_fax: '',
  organization_email: OFFICE_EMAIL,
  organization_website: WEBSITE,
  organization_county: 'Oakville County',
  organization_founded_year: '1923',
  organization_tax_id: '00-0000000',
  organization_identifier: '27104',
  organization_identifier_label: 'FDID',
  organization_fdid: '27104',
  organization_state_id: 'PA-FD-0104',
  organization_department_id: 'OFD-01',
  login_url: `${LINK}/login`,
};

/** overlay_preview_context: a filled office replaces the sample officeholder. */
const OFFICER_CONTEXT: Record<string, string> = Object.fromEntries(
  OFFICES.flatMap((o) => [
    [`${o.office_key}_name`, o.name || `Sample ${o.label}`],
    [`${o.office_key}_title`, o.title],
    [`${o.office_key}_email`, o.email || `${o.office_key.replace(/_/g, '')}@example.org`],
    [`${o.office_key}_phone`, o.phone || '555-0199'],
  ])
);

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
// The department's own next business meeting, as real_record_context finds it.
const [meetYear = '', meetMonth = '01', meetDay = '01'] = dayKey(zoneDay(9)).split('-');
const MEETING_MONTH = MONTHS[Number(meetMonth) - 1] ?? 'January';

const SAMPLES: Record<string, Record<string, string>> = {
  minutes_circulated: { minutes_title: 'November Business Meeting', minutes_url: `${LINK}/minutes/min-november` },
  minutes_open_items_digest: {
    open_count: '6',
    summary: '6 action item(s) from adopted minutes are still open, 2 of them overdue.',
    open_items_html:
      '<table><tr><th>Item</th><th>Owner</th><th>Due</th></tr><tr><td>Price a replacement hose dryer</td><td>Chris Patel</td><td>Overdue</td></tr><tr><td>Update the mutual aid contact list</td><td>Dana Smith</td><td>Overdue</td></tr><tr><td>Book the hall for the open house</td><td>Riya Shah</td><td>Next week</td></tr></table>',
    action_items_url: `${LINK}/minutes/action-items`,
  },
  password_reset: { first_name: 'Alex', reset_url: `${LINK}/reset-password?token=sample`, expiry_minutes: '30' },
  welcome: {
    first_name: 'Alex',
    last_name: 'Tester',
    full_name: 'Alex Tester',
    username: 'e2euser',
    temp_password: 'Sample-Temp-0142',
  },
  event_reminder: {
    recipient_name: 'Alex Tester',
    event_title: 'Monthly Business Meeting',
    event_type: 'Business Meeting',
    event_start: `${MEETING_MONTH} ${Number(meetDay)}, ${meetYear} at 07:00 PM`,
    event_end: '09:00 PM',
    event_month: MEETING_MONTH.slice(0, 3),
    event_day: String(Number(meetDay)),
    location_name: 'Station 1 — Meeting Room',
    location_details: '100 Main Street, Oakville',
    event_url: `${LINK}/events/evt-business-meeting`,
  },
};

/** CHIP_TINTS: the summary card's tint behind each accent. */
const TINTS: Record<string, string> = {
  '#4338ca': '#eef2ff',
  '#1d4ed8': '#eff6ff',
  '#334155': '#f1f5f9',
  '#047857': '#f0fdf4',
  '#b45309': '#fffbeb',
  '#b91c1c': '#fef2f2',
  '#6d28d9': '#faf5ff',
};
const CONTENT_CLASS: Record<string, string> = {
  notice: 'content',
  digest: 'content-digest',
  receipt: 'content-receipt',
};

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fill = (text: string, context: Record<string, string>) =>
  text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => context[name] ?? '');

/** resolve_footer: a key no footer has, or none, means the default. */
function resolveFooter(key: string | null | undefined): Footer {
  const found = library.footers.find((f) => f.key === key);
  const fallback = library.footers.find((f) => f.key === library.default_key) ?? library.footers[0];
  if (!fallback) throw new Error('the footer library is empty');
  return found ?? fallback;
}

function contactValues(footer: Footer) {
  return [
    footer.show_phone ? PHONE : '',
    footer.show_email ? OFFICE_EMAIL : '',
    footer.show_website ? WEBSITE : '',
  ].filter(Boolean);
}

/** email_footers.render_html. */
function footerHtml(footer: Footer) {
  const parts = footer.lines.filter((l) => l.trim()).map((l) => `<p>${escapeHtml(fill(l, ORG_CONTEXT))}</p>`);
  if (footer.show_mailing_address) parts.push(`<p class="muted">${ADDRESS.split('\n').join('<br />')}</p>`);
  const contact = contactValues(footer);
  if (contact.length) parts.push(`<p class="muted">${contact.join(' | ')}</p>`);
  return `<div class="footer">${parts.join('')}</div>`;
}

/** email_footers.render_text. */
function footerText(footer: Footer) {
  const lines = footer.lines.filter((l) => l.trim()).map((l) => fill(l, ORG_CONTEXT));
  if (footer.show_mailing_address) lines.push(...ADDRESS.split('\n'));
  const contact = contactValues(footer);
  if (contact.length) lines.push(contact.join(' | '));
  return `---\n${lines.join('\n')}`;
}

interface PreviewBody {
  context: Record<string, unknown>;
  subject?: string;
  html_body?: string;
  text_body?: string;
  footer_key?: string;
  header_accent?: string;
  status_chip?: string;
  layout?: string;
  member_id?: string;
}

function renderPreview(t: Template, body: PreviewBody) {
  const accent = body.header_accent || t.header_accent;
  const layout = body.layout || t.layout;
  const footer = resolveFooter(body.footer_key ?? t.footer_key);
  const context: Record<string, string> = {
    ...ORG_CONTEXT,
    ...OFFICER_CONTEXT,
    ...(SAMPLES[t.template_type] ?? {}),
    header_accent: accent,
    chip_tint: TINTS[accent] ?? '#f1f5f9',
    status_chip: body.status_chip ?? t.status_chip,
    content_class: CONTENT_CLASS[layout] ?? 'content',
    organization_logo_block: '',
    footer_html: footerHtml(footer),
    footer_text: footerText(footer),
  };
  const html = fill(body.html_body ?? t.html_body, context);
  const text = fill(body.text_body ?? t.text_body ?? '', context);
  return {
    subject: fill(body.subject ?? t.subject, context),
    html_body: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${EMAIL_CSS}</style></head><body>${html}</body></html>`,
    // The plain-text version closes with the footer unless the body places it.
    text_body: text.includes('---\n') ? text : `${text}\n\n${footerText(footer)}`,
  };
}

// ── Mocks ────────────────────────────────────────────────────────────────────

const state = {
  previews: [] as { id: string; body: PreviewBody }[],
  puts: [] as { id: string; body: Record<string, unknown> }[],
  footerPuts: [] as unknown[],
  tests: [] as unknown[],
  resets: [] as string[],
};

const PROFILE = {
  name: 'Oakville Fire Department',
  short_name: 'Oakville FD',
  timezone: ZONE,
  phone: PHONE,
  email: OFFICE_EMAIL,
  website: WEBSITE,
  county: 'Oakville County',
  founded_year: 1923,
  logo: null,
  mailing_address: { line1: '100 Main Street', line2: '', city: 'Oakville', state: 'PA', zip: '17000' },
  physical_address_same: true,
  physical_address: { line1: '100 Main Street', line2: '', city: 'Oakville', state: 'PA', zip: '17000' },
};

const CONTENT_FIELDS = ['subject', 'html_body', 'text_body', 'footer_key', 'header_accent', 'status_chip', 'layout'];

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/email-templates' || url.pathname.startsWith('/api/v1/email-templates/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/email-templates\/?/, '');
      const method = req.method();

      if (path === '') return json(route, templates);
      if (path === 'footers' && method === 'PUT') {
        const body = req.postDataJSON() as { default_key: string; footers: Footer[] };
        state.footerPuts.push(body);
        library.default_key = body.default_key;
        library.footers = body.footers;
        return json(route, footerLibrary());
      }
      if (path === 'footers') return json(route, footerLibrary());

      const [id = '', sub = ''] = path.split('/');
      const target = templates.find((t) => t.id === id);
      // member-email-policy, scheduled and the rest belong to signIn's fixtures.
      if (!target) return route.fallback();

      if (sub === '' && method === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.puts.push({ id, body });
        Object.assign(target, body, { updated_at: new Date().toISOString(), updated_by: ME });
        if (CONTENT_FIELDS.some((f) => f in body)) target.is_customized = true;
        return json(route, target);
      }
      if (sub === '') return json(route, target);
      if (sub === 'backups') return json(route, id === REMINDER.id ? [BACKUP] : []);
      if (sub === 'preview' && method === 'POST') {
        const body = req.postDataJSON() as PreviewBody;
        state.previews.push({ id, body });
        return json(route, renderPreview(target, body));
      }
      if (sub === 'reset' && method === 'POST') {
        state.resets.push(id);
        return json(route, { detail: 'Not expected in this capture' }, 400);
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/officers',
    (route) => json(route, { offices: OFFICES, variables: OFFICER_VARIABLES })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, roster)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/organization/profile',
    (route) => json(route, PROFILE)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings/email/link-domain',
    (route) =>
      json(route, {
        effective_url: LINK,
        configured_url: LINK,
        deployment_url: LINK,
        override_url: null,
        source: 'frontend_url',
        is_loopback: false,
        is_private_network: false,
        is_https: true,
        email_enabled: true,
        allowed_hosts: [new URL(LINK).host],
      })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/message-history/test-email',
    (route) => {
      const body = route.request().postDataJSON() as { to_email: string; template_id: string };
      state.tests.push(body);
      const t = templates.find((x) => x.id === body.template_id) ?? MINUTES;
      return json(route, {
        id: 'msg-test-1',
        organization_id: ORG,
        to_email: TEST_USER.email,
        cc_emails: [],
        bcc_emails: [],
        subject: renderPreview(t, { context: {} }).subject,
        template_type: t.template_type,
        status: 'sent',
        recipient_count: 1,
        sent_at: new Date().toISOString(),
        sent_by: ME,
      });
    }
  );
}

/**
 * Put the caret just after `marker`, as a click there would. A chip moves the
 * caret past what it inserted on the next animation frame, and a recording
 * can hold that frame back past the next keystroke.
 */
async function caretAfter(box: Locator, marker: string) {
  await box.evaluate(async (el, text) => {
    // Let the editor's own frame-delayed caret move land first, or it lands
    // after the next keystroke and puts the caret back one character.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const area = el as HTMLTextAreaElement;
    const at = area.value.indexOf(text);
    if (at < 0) throw new Error('marker not in the body');
    area.focus();
    area.setSelectionRange(at + text.length, at + text.length);
  }, marker);
}

/** Put the HTML body's caret just before `marker`, scrolled into the box's view. */
async function caretBefore(box: Locator, marker: string) {
  await box.evaluate((el, text) => {
    const area = el as HTMLTextAreaElement;
    const at = area.value.indexOf(text);
    if (at < 0) throw new Error('marker not in the body');
    area.focus();
    area.setSelectionRange(at, at);
    const line = area.value.slice(0, at).split('\n').length;
    const height = parseFloat(getComputedStyle(area).lineHeight) || 20;
    area.scrollTop = Math.max(0, line * height - area.clientHeight / 2);
  }, marker);
}

async function type(page: Page, box: Locator, text: string) {
  await tap(page, box);
  await box.pressSequentially(text, { delay: 30 });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-08-email-templates', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // settings.manage: Email Templates, its footers and officers all require
  // it, and the Secretary position does not carry it.
  await signIn(page, { permissions: [...SECRETARY_PERMISSIONS, 'settings.manage'] });
  await mock(page);
  await page.goto('/communications/email-templates');

  const main = page.getByRole('main');
  const sections = page.getByRole('navigation', { name: 'Email settings sections' });
  const filter = main.getByRole('textbox', { name: 'Filter templates' });
  const list = main
    .locator('div.card')
    .filter({ has: page.getByRole('textbox', { name: 'Filter templates' }) })
    .last();
  const row = (name: string) => list.getByRole('button', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) });
  const group = (label: string) => list.getByRole('button', { name: new RegExp(`^${label}`, 'i') });
  const html = main.locator('#template-html');
  const save = main.getByRole('button', { name: 'Save', exact: true });
  const editTab = main.getByRole('button', { name: 'Edit', exact: true });
  const previewTab = main.getByRole('button', { name: 'Preview', exact: true });
  const email = page.frameLocator('iframe[title="Email template preview"]');
  const lastPreview = (id: string) => [...state.previews].reverse().find((p) => p.id === id)?.body;
  // Toasts sit over the section bar. One stays while the pointer rests on it,
  // so move the pointer away, let them all go, then bring the bar into view.
  const clearToasts = async () => {
    await page.mouse.move(SCREEN.width / 2, SCREEN.height * 0.75);
    await expect(page.locator('[data-rht-toaster] [role="status"]')).toHaveCount(0, {
      timeout: 15_000,
    });
  };
  const toSection = async (name: string) => {
    await clearToasts();
    await sections.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await page.waitForTimeout(800);
    await tap(page, sections.getByRole('button', { name, exact: true }));
  };
  const chip = (name: string) => main.getByRole('button', { name: `{{${name}}}`, exact: true });

  await row('Welcome Email').waitFor({ timeout: 15_000 });
  await settle(page);
  // Start with every group closed, so the list opens on its ten headings.
  const open = list.locator('button[aria-expanded="true"]');
  while ((await open.count()) > 0) await open.first().click();
  await expect(list.locator('button[aria-expanded="false"]')).toHaveCount(10);
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);

  await recordShots(page, '07-secretary-08-email-templates', async (shot) => {
    // ── Finding a template ──
    await shot('list', async () => {
      await expect(main.getByRole('heading', { name: 'Email Templates', level: 1 })).toBeVisible();
      for (const [label, count] of [
        ['Members & Accounts', 5],
        ['Prospective Members', 15],
        ['Events & Scheduling', 13],
        ['Training & Certifications', 29],
        ['Meetings & Minutes', 8],
        ['Elections & Voting', 10],
        ['Inventory & Property', 3],
        ['Performance Evaluations', 7],
        ['Suggestion Boxes', 1],
        ['Department Store', 10],
      ] as const) {
        await expect(group(label)).toHaveText(new RegExp(`${count}$`));
      }
      await expect(group('Other')).toHaveCount(0);
      await centre(page, group('Meetings & Minutes'));
      await page.waitForTimeout(1500);
    });

    await shot('search', async () => {
      await type(page, filter, 'reminder');
      await expect(row('Event Reminder')).toBeVisible();
      await expect(row('Shift Reminder')).toBeVisible();
      await expect(row('Action Item Reminder (Minutes)')).toBeVisible();
      await expect(list.locator('button[aria-expanded="false"]')).toHaveCount(0);
      await page.waitForTimeout(2200);
      await filter.fill('');
      await expect(list.locator('button[aria-expanded="false"]')).toHaveCount(10);
    });

    await shot('groups', async () => {
      await tap(page, group('Meetings & Minutes'));
      await expect(row('Minutes Ready for Review')).toBeVisible();
      await expect(row('Open Action Items Digest')).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, group('Elections & Voting'));
      await expect(row('Nominations Open')).toBeVisible();
      await expect(row('Pre-Meeting Package')).toBeVisible();
      await centre(page, group('Elections & Voting'));
    });

    // ── Off means off ──
    const toggleOff = main.getByRole('button', { name: 'Switch this email off' });
    await shot('off', async () => {
      await tap(page, row('Open Action Items Digest'));
      await expect(main.locator('#template-subject')).toHaveValue(DIGEST.subject);
      await centre(page, toggleOff);
      await expect(toggleOff.locator('xpath=..').getByText('Active', { exact: true })).toBeVisible();
      await tap(page, toggleOff);
      const ask = page.getByRole('dialog', { name: 'Switch this email off?' });
      await expect(ask).toContainText('Open Action Items Digest will not be sent to anyone');
      await page.waitForTimeout(1200);
      await tap(page, ask.getByRole('button', { name: 'Switch off' }));
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({ id: DIGEST.id, body: { is_active: false } });
      await expect(main.getByText('Off — not sent', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await tap(page, list.getByRole('button', { name: 'Off', exact: true }));
      await expect(row('Open Action Items Digest')).toContainText('Off');
      await expect(list.locator('button[aria-expanded]')).toHaveCount(1);
      await centre(page, list);
    });

    await shot('always', async () => {
      await tap(page, list.getByRole('button', { name: 'All', exact: true }));
      await tap(page, group('Members & Accounts'));
      await tap(page, row('Password Reset'));
      await expect(main.locator('#template-subject')).toHaveValue(byType('password_reset').subject);
      const status = main.getByText('Always sent', { exact: true });
      await centre(page, status);
      await expect(toggleOff).toBeDisabled();
    });

    // ── Signing them ──
    await shot('signature', async () => {
      await tap(page, row('Minutes Ready for Review'));
      await expect(main.locator('#template-subject')).toHaveValue(MINUTES.subject);
      await centre(page, html);
      await caretBefore(html, CARD_END);
      await html.pressSequentially('\n        <p>Regards,<br />', { delay: 30 });
      const officers = main.getByRole('button', { name: /^Officer Signature Variables \(52\)/ });
      await tap(page, officers);
      await tap(page, chip('secretary_name'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{secretary_name}}');
      await html.pressSequentially('<br />', { delay: 30 });
      await tap(page, chip('secretary_title'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{secretary_title}}');
      await html.pressSequentially('</p>', { delay: 30 });
      await expect(html).toHaveValue(SIGNED);
      await centre(page, html);
    });

    await shot('preview', async () => {
      await clearToasts();
      await tap(page, previewTab);
      await expect(main.getByText('Unsaved', { exact: true })).toBeVisible();
      await expect(email.getByText('Alex Tester')).toBeVisible();
      expect(lastPreview(MINUTES.id)).toEqual({
        context: {},
        subject: MINUTES.subject,
        html_body: SIGNED,
        text_body: MINUTES.text_body,
        footer_key: '',
        header_accent: MINUTES.header_accent,
        status_chip: MINUTES.status_chip,
        layout: MINUTES.layout,
      });
      const signed = email.locator('p', { hasText: 'Regards,' });
      await expect(signed).toContainText('Alex Tester');
      await expect(signed).toContainText('Secretary');
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await signed.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1500);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(2);
      expect(state.puts[1]).toEqual({ id: MINUTES.id, body: { html_body: SIGNED } });
      await expect(page.getByText('Template saved').last()).toBeVisible();
      const sendTest = main.getByRole('button', { name: 'Send Test to Me' });
      await expect(sendTest).toBeEnabled();
      await tap(page, sendTest);
      await expect.poll(() => state.tests.length).toBe(1);
      expect(state.tests[0]).toEqual({ to_email: '', template_id: MINUTES.id });
      await expect(page.getByText('Test email sent to your inbox')).toBeVisible();
    });

    await shot('officers', async () => {
      await toSection('Officers');
      await main.getByRole('heading', { name: 'Department Officers', level: 2 }).waitFor();
      const office = (label: string) =>
        main
          .locator('div.card')
          .filter({ has: page.getByRole('heading', { name: label, level: 4, exact: true }) })
          .last();
      await expect(office('Secretary')).toContainText('Auto-detected');
      await expect(office('Secretary')).toContainText('Alex Tester — Secretary');
      await expect(office('Chief')).toContainText('Pat Morgan');
      await expect(office('Vice President')).toContainText('Vacant');
      await expect(office('Vice President')).toContainText('No holder');
      await centre(page, office('Secretary'));
    });

    // ── Footers ──
    const footerCard = (i: number) =>
      main
        .locator(`#footer-${i}-name`)
        .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " card ")][1]');
    await shot('footers', async () => {
      await toSection('Footers');
      await main.getByRole('heading', { name: 'Footers', level: 2 }).waitFor();
      await expect(main.locator('#footer-0-name')).toHaveValue('Internal — members');
      await expect(main.locator('#footer-1-name')).toHaveValue('Public — outside the department');
      await expect(main.locator('#footer-2-name')).toHaveValue('Official notice — on the record');
      await expect(footerCard(0).getByText('Default', { exact: true })).toBeVisible();
      await centre(page, footerCard(0));
      await page.waitForTimeout(2200);
      await expect(footerCard(1).getByRole('checkbox', { name: /^Mailing address/ })).toBeChecked();
      await centre(page, footerCard(1));
      await page.waitForTimeout(2600);
      await centre(page, footerCard(2));
    });

    await shot('contact', async () => {
      const phone = footerCard(2).getByRole('checkbox', { name: /^Phone/ });
      await centre(page, phone);
      await tap(page, phone);
      await expect(phone).not.toBeChecked();
      await page.waitForTimeout(900);
      const card = main.getByRole('heading', { name: 'Department contact details' });
      await centre(page, card);
      await expect(main.getByLabel('Phone', { exact: true })).toHaveValue(PHONE);
      await page.waitForTimeout(1800);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.footerPuts.length).toBe(1);
      expect(state.footerPuts[0]).toEqual({
        default_key: 'internal',
        footers: [FOOTERS[0], FOOTERS[1], { ...FOOTERS[2], show_phone: false, show_contact: true }],
      });
      await expect(page.getByText('Footers saved')).toBeVisible();
    });

    await shot('usage', async () => {
      const used = footerCard(1).getByText('12 templates close with this footer.');
      await centre(page, used);
      await expect(footerCard(0)).toContainText('84 templates close with this footer.');
      await expect(footerCard(2)).toContainText('5 templates close with this footer.');
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Delete footer Public — outside the department' }));
      const ask = page.getByRole('dialog', { name: 'Delete this footer?' });
      await expect(ask).toContainText(
        '12 templates currently close with it; they will fall back to the default footer.'
      );
      await page.waitForTimeout(2200);
      await tap(page, ask.getByRole('button', { name: 'Keep it' }));
      await ask.waitFor({ state: 'detached' });
      await expect(main.locator('#footer-1-name')).toHaveValue('Public — outside the department');
      expect(state.footerPuts).toHaveLength(1);
    });

    const footerSelect = main.locator('#template-footer');
    await shot('pick', async () => {
      await toSection('Templates');
      await clearToasts();
      await tap(page, editTab);
      await expect(footerSelect).toHaveValue('');
      await expect(footerSelect.locator('option').first()).toHaveText('Department default — Internal — members');
      await centre(page, footerSelect);
      await choose(page, footerSelect, 'official');
      await expect(main.locator('#footer-hint')).toHaveText(FOOTERS[2]?.description ?? '');
      await page.waitForTimeout(1500);
      await clearToasts();
      await tap(page, previewTab);
      const closing = email.locator('.footer');
      await expect(closing).toContainText('This is an official department notice from Oakville Fire Department.');
      await expect(closing).not.toContainText(PHONE);
      expect(lastPreview(MINUTES.id)?.footer_key).toBe('official');
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await closing.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    });

    // ── Nine more things you can put in an email ──
    await shot('identifier', async () => {
      await clearToasts();
      await tap(page, editTab);
      const variables = main.getByRole('button', { name: /^Available Variables \(23\)/ });
      await tap(page, variables);
      await expect(chip('organization_tax_id')).toBeVisible();
      await expect(chip('organization_county')).toBeVisible();
      await expect(chip('organization_founded_year')).toBeVisible();
      await centre(page, chip('organization_identifier_label'));
      await page.waitForTimeout(1200);
      await caretBefore(html, `</p>${CARD_END}`);
      await html.pressSequentially('<br />', { delay: 30 });
      await tap(page, chip('organization_identifier_label'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{organization_identifier_label}}');
      await html.pressSequentially(' ', { delay: 30 });
      await tap(page, chip('organization_identifier'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{organization_identifier}}');
      await expect(html).toHaveValue(IDENTIFIED);
      await clearToasts();
      await tap(page, previewTab);
      const signed = email.locator('p', { hasText: 'Regards,' });
      await expect(signed).toContainText('FDID 27104');
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await signed.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1200);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(3);
      expect(state.puts[2]).toEqual({ id: MINUTES.id, body: { html_body: IDENTIFIED, footer_key: 'official' } });
      await expect(page.getByText('Template saved').last()).toBeVisible();
    });

    // ── Your emails look different now ──
    await shot('previous', async () => {
      await clearToasts();
      await tap(page, editTab);
      // The group may already be open from earlier in the walkthrough, and a
      // tap would close it.
      const events = group('Events & Scheduling');
      if ((await events.getAttribute('aria-expanded')) !== 'true') await tap(page, events);
      // Let the group finish opening before reaching into it.
      await page.waitForTimeout(600);
      await centre(page, row('Event Reminder'));
      await page.waitForTimeout(800);
      await tap(page, row('Event Reminder'));
      await expect(main.locator('#template-subject')).toHaveValue(REMINDER.subject);
      const panel = main.getByRole('region', { name: 'Previous version (before the redesign)' });
      await panel.waitFor();
      await expect(panel).toContainText(OLD_SUBJECT);
      await centre(page, panel);
      await page.waitForTimeout(1500);
      await tap(page, panel.getByRole('button', { name: 'Load this wording' }));
      await expect(page.getByText('Loaded into the editor. Check the preview, then Save to keep it.')).toBeVisible();
      await expect(main.locator('#template-subject')).toHaveValue(OLD_SUBJECT);
      await clearToasts();
      await tap(page, previewTab);
      await expect(email.getByText('Doors open fifteen minutes early', { exact: false })).toBeVisible();
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await page.waitForTimeout(1500);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(4);
      expect(state.puts[3]).toEqual({
        id: REMINDER.id,
        body: {
          subject: BACKUP.restored_subject,
          html_body: BACKUP.restored_html_body,
          text_body: BACKUP.restored_text_body,
        },
      });
      await expect(page.getByText('Template saved').last()).toBeVisible();
    });

    await shot('reset', async () => {
      await clearToasts();
      await tap(page, editTab);
      const reset = main.getByRole('button', { name: 'Reset', exact: true });
      await centre(page, reset);
      await tap(page, reset);
      const ask = page.getByRole('dialog', { name: 'Reset to Default' });
      await expect(ask).toContainText('You cannot undo this.');
      await page.waitForTimeout(2200);
      await tap(page, ask.getByRole('button', { name: 'Cancel', exact: true }));
      await ask.waitFor({ state: 'detached' });
      expect(state.resets).toEqual([]);
      const edited = row('Event Reminder');
      await expect(edited).toContainText('Edited · sent 388 times');
      await expect(row('Shift Reminder')).toContainText('Default · sent 1,204 times');
      await centre(page, edited);
    });
  });
});
