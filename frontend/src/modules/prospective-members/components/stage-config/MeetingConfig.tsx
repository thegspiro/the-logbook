import React from 'react';
import type { MeetingStageConfig, MeetingType, StageConfig } from '../../types';
import type { EventListItem } from '@/types/event';

interface MeetingConfigProps {
  config: StageConfig;
  setConfig: React.Dispatch<React.SetStateAction<StageConfig>>;
  customCategories: string[];
  getNextEventForType: (eventType: string, category?: string) => EventListItem | undefined;
  renderEventPreview: (eventType: string | undefined, category?: string) => React.ReactNode;
  /** Whether the org has the Cal.com integration connected. */
  calcomConnected?: boolean;
  /** True once the integrations list has loaded (avoids a hint flash). */
  integrationsReady?: boolean;
  errors: Record<string, string>;
}

const MEETING_TYPE_OPTIONS: { value: MeetingType; label: string; description: string }[] = [
  {
    value: 'chief_meeting',
    label: 'Meeting with Chief',
    description: 'One-on-one or small group meeting with the chief.',
  },
  {
    value: 'president_meeting',
    label: 'Meeting with President',
    description: 'One-on-one meeting with the department president.',
  },
  { value: 'informational', label: 'Informational Meeting', description: 'General info session about the department.' },
  { value: 'business_meeting', label: 'Business Meeting', description: 'Attend a regular business meeting.' },
  { value: 'other', label: 'Other', description: 'Custom meeting type.' },
];

const EVENT_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: 'business_meeting', label: 'Business Meeting' },
  { value: 'training', label: 'Training' },
  { value: 'public_education', label: 'Public Education' },
  { value: 'social', label: 'Social' },
  { value: 'fundraiser', label: 'Fundraiser' },
  { value: 'ceremony', label: 'Ceremony' },
  { value: 'recruitment', label: 'Recruitment' },
  { value: 'other', label: 'Other' },
];

const MeetingConfig: React.FC<MeetingConfigProps> = ({
  config,
  setConfig,
  customCategories,
  getNextEventForType,
  renderEventPreview,
  calcomConnected = false,
  integrationsReady = false,
  errors,
}) => {
  const meetingConfig = config as MeetingStageConfig;
  const schedulingProvider = meetingConfig.scheduling_provider ?? 'manual';

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="stage-meeting-type" className="text-theme-text-muted mb-2 block text-sm">
          Meeting Type
        </label>
        <select
          id="stage-meeting-type"
          value={meetingConfig.meeting_type}
          onChange={(e) => setConfig({ ...meetingConfig, meeting_type: e.target.value as MeetingType })}
          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
        >
          {MEETING_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <p className="text-theme-text-muted mt-1 text-xs">
          {MEETING_TYPE_OPTIONS.find((o) => o.value === meetingConfig.meeting_type)?.description}
        </p>
      </div>
      <div>
        <label htmlFor="stage-meeting-event-type" className="text-theme-text-muted mb-2 block text-sm">
          Auto-Link Event Type
        </label>
        <select
          id="stage-meeting-event-type"
          value={meetingConfig.linked_event_type ?? ''}
          onChange={(e) => {
            const eventType = e.target.value || undefined;
            const nextEvent = eventType
              ? getNextEventForType(eventType, meetingConfig.linked_event_category)
              : undefined;
            setConfig({
              ...meetingConfig,
              linked_event_type: eventType,
              linked_event_category: eventType ? meetingConfig.linked_event_category : undefined,
              linked_event_id: nextEvent?.id,
            });
          }}
          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
        >
          <option value="">None — enter details manually</option>
          {EVENT_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              Next {opt.label}
            </option>
          ))}
        </select>
        <p className="text-theme-text-muted mt-1 text-xs">
          When this stage activates, the next upcoming event of this type will be auto-linked. Naming an event also
          makes attendance required: applicants cannot be advanced off this stage, by hand or otherwise, until they are
          checked in at one. Leave this as &ldquo;None&rdquo; for a meeting nothing records, such as a one-on-one with
          the chief.
        </p>
        {errors.linked_event_type && (
          <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.linked_event_type}</p>
        )}
      </div>
      {meetingConfig.linked_event_type && customCategories.length > 0 && (
        <div>
          <label htmlFor="stage-meeting-event-category" className="text-theme-text-muted mb-2 block text-sm">
            Event Category (optional)
          </label>
          <select
            id="stage-meeting-event-category"
            value={meetingConfig.linked_event_category ?? ''}
            onChange={(e) => {
              const category = e.target.value || undefined;
              const nextEvent = getNextEventForType(meetingConfig.linked_event_type ?? '', category);
              setConfig({
                ...meetingConfig,
                linked_event_category: category,
                linked_event_id: nextEvent?.id,
              });
            }}
            className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
          >
            <option value="">Any category</option>
            {customCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <p className="text-theme-text-muted mt-1 text-xs">
            Narrow auto-linking to events with this specific category (e.g., &ldquo;Information Session&rdquo;).
          </p>
        </div>
      )}
      {meetingConfig.linked_event_type && (
        <div>{renderEventPreview(meetingConfig.linked_event_type, meetingConfig.linked_event_category)}</div>
      )}
      <div>
        <label htmlFor="stage-meeting-description" className="text-theme-text-muted mb-2 block text-sm">
          Meeting Details (optional)
        </label>
        <textarea
          id="stage-meeting-description"
          value={meetingConfig.meeting_description ?? ''}
          onChange={(e) => setConfig({ ...meetingConfig, meeting_description: e.target.value })}
          placeholder="e.g., Meet with Chief Smith to discuss expectations and department culture…"
          rows={2}
          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring w-full resize-none rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
        />
      </div>
      {calcomConnected && (
        <div className="border-theme-surface-border mt-4 rounded-lg border border-dashed p-3">
          <label htmlFor="stage-meeting-scheduling" className="text-theme-text-muted mb-2 block text-sm">
            Scheduling
          </label>
          <select
            id="stage-meeting-scheduling"
            value={schedulingProvider}
            onChange={(e) => {
              const provider = e.target.value as MeetingStageConfig['scheduling_provider'];
              setConfig({
                ...meetingConfig,
                scheduling_provider: provider,
                // Drop the booking URL when switching back to manual so a stale
                // link is never surfaced to applicants.
                calcom_booking_url: provider === 'calcom' ? meetingConfig.calcom_booking_url : undefined,
              });
            }}
            className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
          >
            <option value="manual">Manual — coordinator arranges the meeting</option>
            <option value="calcom">Cal.com — applicant self-schedules</option>
          </select>
          {schedulingProvider === 'calcom' && (
            <div className="mt-3">
              <label htmlFor="stage-meeting-calcom-url" className="text-theme-text-muted mb-2 block text-sm">
                Cal.com Booking Link
              </label>
              <input
                autoComplete="off"
                id="stage-meeting-calcom-url"
                type="url"
                value={meetingConfig.calcom_booking_url ?? ''}
                onChange={(e) =>
                  setConfig({ ...meetingConfig, calcom_booking_url: e.target.value.trim() || undefined })
                }
                placeholder="https://cal.com/your-department/interview"
                className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                Applicants see a &ldquo;Schedule&rdquo; button linking here on their public status page.
              </p>
            </div>
          )}
        </div>
      )}
      {!calcomConnected && integrationsReady && (
        <p className="text-theme-text-muted mt-4 text-xs">
          Want applicants to self-schedule?{' '}
          <a href="/integrations" className="text-red-700 underline hover:text-red-600 dark:text-red-400">
            Connect Cal.com
          </a>{' '}
          to add a booking link to this stage.
        </p>
      )}
      <label className="text-theme-text-secondary mt-4 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={meetingConfig.auto_advance ?? false}
          onChange={(e) => setConfig({ ...meetingConfig, auto_advance: e.target.checked })}
          className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
        />
        Auto-advance when the event's attendance is finalized
      </label>
      <p className="text-theme-text-muted ml-6 text-xs">
        Automatically complete this step and advance the applicant once the linked event&apos;s attendance is finalized
        &mdash; when the organizer runs End Event, records its actual end time, or finalizes attendance. A sign-in at
        the door is not enough on its own, because a roster can still change until the event is closed out. An event
        nobody finalizes settles on its own a few days after it ends.
      </p>
      {meetingConfig.auto_advance &&
        schedulingProvider !== 'calcom' &&
        !meetingConfig.linked_event_type &&
        !meetingConfig.linked_event_id && (
          <p className="mt-1 ml-6 text-xs text-amber-700 dark:text-amber-400">
            Set an Auto-Link Event Type above — without one, this stage names no event, so no attendance can advance it.
          </p>
        )}
    </div>
  );
};

export default MeetingConfig;
