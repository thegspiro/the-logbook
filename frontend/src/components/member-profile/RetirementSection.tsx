/**
 * Marking a Life member Retired, and bringing them back.
 *
 * Retired means they stepped away from the department and are still a Life
 * member (owner decision 2026-12-27). It is a mark beside the membership
 * status, and not the account status that ends a membership. Each change saves
 * on its own and emails the member.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../Modal';
import { ClearanceDialogButtons } from './ClearanceDialogs';
import { FormField } from '../ux/FormField';
import { memberRetirementService, type RetirementChange } from '../../services/memberRetirementService';
import { formatCalendarDate, getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';

interface RetirementSectionProps {
  userId: string;
  memberName: string;
  retiredOn: string | null | undefined;
  isSelf: boolean;
  tz: string;
  onChanged: () => void;
}

const shiftsReleased = (count: number): string =>
  count > 0 ? ` They were taken off ${count} ${count === 1 ? 'shift' : 'shifts'}.` : '';

export const RetirementSection: React.FC<RetirementSectionProps> = ({
  userId,
  memberName,
  retiredOn,
  isSelf,
  tz,
  onChanged,
}) => {
  const [open, setOpen] = useState(false);

  const settle = (change: RetirementChange) => {
    setOpen(false);
    const done = change.retired_on
      ? `${memberName} is marked Retired.${shiftsReleased(change.shifts_released)}`
      : `${memberName} is no longer marked Retired.`;
    if (change.email_sent) {
      toast.success(`${done} They were emailed.`);
    } else {
      // Never silent: the officer has to pass it on when the email could not.
      toast.error(`${done} The email did not go out, so please tell them yourself.`);
    }
    onChanged();
  };

  return (
    <section className="card p-6" aria-labelledby="retirement-heading">
      <h2 id="retirement-heading" className="text-theme-text-primary mb-1 text-lg font-semibold">
        Retired
      </h2>
      {retiredOn ? (
        <p className="text-theme-text-secondary text-sm">
          Retired since {formatCalendarDate(retiredOn)}. They are still a Life member and can sign in. They take no
          shifts and are not checked against training or other requirements.
        </p>
      ) : (
        <p className="text-theme-text-secondary text-sm">
          For a Life member who has stepped away from the department, for example by moving. They stay a Life member.
          For someone who has left the department, change their status on the Account tab instead.
        </p>
      )}
      {isSelf ? (
        <p className="text-theme-text-muted mt-3 text-sm">Another officer has to change this for you.</p>
      ) : (
        <button type="button" className="btn-secondary mt-3 text-sm" onClick={() => setOpen(true)}>
          {retiredOn ? 'Bring back from Retired' : 'Mark as Retired'}
        </button>
      )}
      {open && (
        <RetirementDialog
          userId={userId}
          memberName={memberName}
          retired={Boolean(retiredOn)}
          tz={tz}
          onClose={() => setOpen(false)}
          onDone={settle}
        />
      )}
    </section>
  );
};

interface RetirementDialogProps {
  userId: string;
  memberName: string;
  retired: boolean;
  tz: string;
  onClose: () => void;
  onDone: (change: RetirementChange) => void;
}

const RetirementDialog: React.FC<RetirementDialogProps> = ({ userId, memberName, retired, tz, onClose, onDone }) => {
  const today = getTodayLocalDate(tz);
  const [since, setSince] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!retired && (!since || since > today)) {
      setDateError(since ? 'Choose today or an earlier date.' : 'Enter the date they retired.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      onDone(
        retired ? await memberRetirementService.bringBack(userId) : await memberRetirementService.retire(userId, since)
      );
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The change was not saved.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={retired ? `Bring ${memberName} back from Retired` : `Mark ${memberName} as Retired`}
      isDirty={since !== today}
      onSubmit={(event) => void submit(event)}
      noValidate
      footer={
        <ClearanceDialogButtons
          saving={saving}
          label={retired ? 'Bring back and email them' : 'Mark as Retired and email them'}
          onClose={onClose}
        />
      }
    >
      <div className="text-theme-text-secondary space-y-4 text-sm">
        {retired ? (
          <>
            <p>
              &ldquo;No longer rides&rdquo; and &ldquo;Exempt from Compliance&rdquo; are turned off, so the
              department&apos;s requirements apply to them again.
            </p>
            <p>
              If their member class staffs apparatus, they start as not cleared to staff. An officer can clear them once
              they meet the requirements.
            </p>
          </>
        ) : (
          <>
            <ul className="list-disc space-y-1 pl-5">
              <li>They keep Life membership, can sign in, and still get meeting notices, ballots and announcements.</li>
              <li>They are taken off shifts that have not started and cannot sign up for more.</li>
              <li>They are not checked against training or other requirements, and get no reminders about them.</li>
              <li>Whether they count toward quorum and may vote follows your department&apos;s settings.</li>
              <li>Any positions they hold are not changed. Remove those yourself if they should end.</li>
            </ul>
            <FormField label="Retired since" required error={dateError}>
              {(field) => (
                <input
                  {...field}
                  type="date"
                  max={today}
                  className="form-input"
                  value={since}
                  onChange={(event) => {
                    setSince(event.target.value);
                    setDateError(null);
                  }}
                />
              )}
            </FormField>
          </>
        )}
        {error && (
          <p role="alert" className="text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};

export default RetirementSection;
