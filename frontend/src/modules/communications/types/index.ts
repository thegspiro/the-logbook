/**
 * Communications Module Types
 *
 * Re-exports email template types from the global service layer.
 */

export type {
  EmailTemplate,
  EmailAttachment,
  EmailTemplateUpdate,
  EmailTemplatePreview,
  TemplatePreviewOverrides,
  EmailAppearance,
  EmailAppearanceChoice,
  EmailFooter,
  EmailFooterContactDetails,
  EmailFooterLibrary,
  TemplateVariable,
  ScheduledEmail,
  ScheduledEmailCreate,
  ScheduledEmailUpdate,
  MessageHistoryRecord,
  MessageHistoryListResponse,
  RecipientReport,
  RecipientReportChannel,
  RecipientReportMessage,
  RecipientReportPosition,
  SendTestEmailRequest,
  DepartmentOfficer,
  OfficerCandidate,
  OfficerDirectory,
  OfficerUpdate,
  OfficerVariable,
} from '../../../services/api';
