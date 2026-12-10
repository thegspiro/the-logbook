import type { MonthlyEmailsSettings } from '../../types/training';

/** The backend's defaults (monthly_training_settings.normalize_monthly_emails). */
export const DEFAULT_MONTHLY_EMAILS: MonthlyEmailsSettings = {
  memberSummary: { enabled: false, expiringWithinDays: 90 },
  officerReport: { enabled: false, positions: ['training_officer'] },
  chiefEscalation: { enabled: false, positions: ['chief'] },
};
