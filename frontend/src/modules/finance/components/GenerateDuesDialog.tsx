/**
 * Bill a dues schedule for one of its periods.
 *
 * One schedule bills each member once per period (owner decision 2026-12-23).
 * Which periods can be billed, and which one is being collected now, are the
 * backend's answers; this dialog only lists them (CLAUDE.md pitfall #29).
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '@/components/Modal';
import { FormField } from '@/components/ux/FormField';
import { useTimezone } from '@/hooks/useTimezone';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { duesService } from '../services/api';
import type { DuesPeriod, DuesSchedule } from '../types';

interface GenerateDuesDialogProps {
  schedule: DuesSchedule;
  onClose: () => void;
  onGenerated: () => void;
}

const membersBilled = (count: number): string =>
  count === 0 ? 'nobody billed yet' : count === 1 ? '1 member billed' : `${String(count)} members billed`;

const resultMessage = (generated: number, exempt: number, period: string): string => {
  if (generated === 0) return `Everyone this schedule bills already has dues for ${period}`;
  const billed = `Dues for ${period} generated for ${generated === 1 ? '1 member' : `${String(generated)} members`}`;
  return exempt === 0 ? billed : `${billed}, ${String(exempt)} of them exempt`;
};

export const GenerateDuesDialog: React.FC<GenerateDuesDialogProps> = ({ schedule, onClose, onGenerated }) => {
  const tz = useTimezone();
  const [periods, setPeriods] = useState<DuesPeriod[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    duesService
      .periods(schedule.id)
      .then((loaded) => {
        if (!current) return;
        setPeriods(loaded);
        setSelectedKey((loaded.find((p) => p.suggested) ?? loaded[0])?.key ?? '');
      })
      .catch((err: unknown) => {
        if (current) setLoadError(getErrorMessage(err, 'Could not load the periods to bill'));
      });
    return () => {
      current = false;
    };
  }, [schedule.id]);

  const selected = periods?.find((p) => p.key === selectedKey);

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!selected || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { generated, exempt } = await duesService.generateDues(schedule.id, selected.key);
      toast.success(resultMessage(generated, exempt, selected.label));
      onGenerated();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not generate dues'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Generate dues"
      titleId="generate-dues-title"
      aria-describedby="generate-dues-description"
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving || !selected} className="btn-primary">
            Generate dues
          </button>
          <button type="button" onClick={onClose} className="btn-secondary">
            Not now
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p id="generate-dues-description" className="text-theme-text-secondary text-sm">
          Bills each active member this schedule covers {formatCurrency(schedule.amount)} under &ldquo;{schedule.name}
          &rdquo;, once per period. Members already billed for the period are skipped, so running it again only adds
          members who joined since. A member who was exempt last period starts this one exempt too.
        </p>
        {loadError && (
          <p role="alert" className="alert-danger">
            {loadError}
          </p>
        )}
        {!loadError && periods === null && (
          <p role="status" className="text-theme-text-secondary text-sm">
            Loading periods…
          </p>
        )}
        {periods?.length === 0 && (
          <p className="alert-warning">
            No period of this schedule falls due inside its fiscal year. Edit the schedule&rsquo;s due date or fiscal
            year first.
          </p>
        )}
        {periods && periods.length > 0 && (
          <FormField
            id="generate-dues-period"
            label="Period to bill"
            error={error ?? undefined}
            hint={
              selected
                ? `Due ${formatDate(selected.dueDate, tz)}, ${membersBilled(selected.membersBilled)}.`
                : undefined
            }
          >
            {(field) => (
              <select
                {...field}
                className="form-input"
                value={selectedKey}
                onChange={(e) => {
                  setSelectedKey(e.target.value);
                  setError(null);
                }}
              >
                {periods.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        )}
      </div>
    </Modal>
  );
};
