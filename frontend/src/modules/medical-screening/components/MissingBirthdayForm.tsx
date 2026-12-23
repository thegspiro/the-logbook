/**
 * Adds the birthday a birth-month requirement needs, where none is on file
 * (owner decision 2026-12-22: the coordinator adds it). It fills a blank only;
 * a wrong birthday is corrected on the member's profile.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { useAuthStore } from '../../../stores/authStore';
import { useTimezone } from '../../../hooks/useTimezone';
import { getTodayLocalDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { FormField } from '../../../components/ux/FormField';
import { medicalScreeningService } from '../services/api';
import type { ComplianceSubject } from './SubjectCompliancePanel';

interface MissingBirthdayFormProps {
  subject: ComplianceSubject;
  onAdded: () => void;
}

export const MissingBirthdayForm: React.FC<MissingBirthdayFormProps> = ({ subject, onAdded }) => {
  const canManage = useAuthStore((state) => state.checkPermission('medical_screening.manage'));
  const tz = useTimezone();
  const [born, setBorn] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!born) {
      setError('Enter the date of birth');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await medicalScreeningService.addBirthday({
        [subject.type === 'user' ? 'user_id' : 'prospect_id']: subject.id,
        date_of_birth: born,
      });
      toast.success('Birthday added');
      onAdded();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not add the birthday'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="alert-warning space-y-3">
      <p className="text-sm">
        {subject.name} has no birthday on file, so a due date can&apos;t be worked out.
        {canManage ? ' Add it here.' : ' Ask your physicals coordinator to add it.'}
      </p>
      {canManage && (
        <form onSubmit={(event) => void save(event)} noValidate className="flex flex-wrap items-end gap-3">
          <FormField label="Date of birth" error={error} id="screening-birthday">
            {(field) => (
              <input
                {...field}
                type="date"
                max={getTodayLocalDate(tz)}
                value={born}
                onChange={(event) => {
                  setBorn(event.target.value);
                  setError(undefined);
                }}
                className="form-input"
              />
            )}
          </FormField>
          <button type="submit" disabled={saving} className="btn-secondary">
            {saving ? 'Adding…' : 'Add birthday'}
          </button>
        </form>
      )}
    </div>
  );
};
