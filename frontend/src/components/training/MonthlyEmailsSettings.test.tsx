/**
 * The monthly training emails section of the compliance configuration page.
 *
 * The three cards edit the `monthly_emails` the page saves with its Save
 * button; the "Required" checkbox edits the page's draft of the member email
 * policy, which the page writes on Save, and only for someone who may change
 * it. Turning the chief's email on makes it required, so a chief cannot opt
 * out of the escalation the department asked for.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockPreview = vi.fn();
vi.mock('../../services/trainingServices', () => ({
  complianceConfigService: {
    previewMonthlyEmail: (...args: unknown[]) => mockPreview(...args) as unknown,
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  },
}));

import MonthlyEmailsSettings from './MonthlyEmailsSettings';
import { reachesNobody } from './monthlyEmailsRecipients';
import { DEFAULT_MONTHLY_EMAILS } from './monthlyEmailsDefaults';
import type { MonthlyEmailsSettings as Settings } from '../../types/training';

const positions = [
  { key: 'training_officer', label: 'Training Officer' },
  { key: 'fire_chief', label: 'Fire Chief' },
  { key: 'captain', label: 'Captain' },
];

interface Overrides {
  value?: Settings;
  canEditRequired?: boolean;
  canPreviewNamedReports?: boolean;
  requiredKinds?: string[];
  escalatingRequirements?: { name: string; days: number }[];
}

function setup(overrides: Overrides = {}) {
  const onChange = vi.fn();
  const onRequiredChange = vi.fn();
  render(
    <MonthlyEmailsSettings
      value={overrides.value ?? DEFAULT_MONTHLY_EMAILS}
      onChange={onChange}
      canEditRequired={overrides.canEditRequired ?? true}
      canPreviewNamedReports={overrides.canPreviewNamedReports ?? true}
      requiredKinds={overrides.requiredKinds ?? []}
      onRequiredChange={onRequiredChange}
      positions={positions}
      escalatingRequirements={overrides.escalatingRequirements ?? []}
    />
  );
  return { onChange, onRequiredChange };
}

describe('MonthlyEmailsSettings', () => {
  beforeEach(() => {
    mockPreview.mockReset();
    mockPreview.mockResolvedValue({ sent: true, detail: 'Preview sent to you@example.com.' });
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it('renders the three emails', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Member summary' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Training officer report' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Chief's escalation" })).toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(3);
  });

  it('toggling the officer report flips only its enabled flag', async () => {
    const { onChange } = setup();
    await userEvent.click(screen.getByRole('switch', { name: 'Training officer report' }));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_MONTHLY_EMAILS,
      officerReport: { ...DEFAULT_MONTHLY_EMAILS.officerReport, enabled: true },
    });
  });

  it('disables the Required checkbox for someone who cannot change it', () => {
    setup({ canEditRequired: false });
    for (const box of screen.getAllByRole('checkbox', { name: /^Required/ })) {
      expect(box).toBeDisabled();
    }
    expect(screen.getAllByText('Changed on Member Emails & Texts by an administrator')).not.toHaveLength(0);
  });

  it('the Required checkbox reports the change to the page', async () => {
    const { onRequiredChange } = setup({ requiredKinds: ['monthly_training_summary'] });
    const boxes = screen.getAllByRole('checkbox', { name: /^Required/ });
    expect(boxes[0]).toBeChecked();
    await userEvent.click(boxes[1] as HTMLElement);
    expect(onRequiredChange).toHaveBeenCalledWith('training_officer_monthly_report', true);
  });

  it('turning the chief email on makes it required, once', async () => {
    const { onChange, onRequiredChange } = setup();
    await userEvent.click(screen.getByRole('switch', { name: "Chief's escalation" }));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_MONTHLY_EMAILS,
      chiefEscalation: { ...DEFAULT_MONTHLY_EMAILS.chiefEscalation, enabled: true },
    });
    expect(onRequiredChange).toHaveBeenCalledTimes(1);
    expect(onRequiredChange).toHaveBeenCalledWith('chief_training_escalation', true);
  });

  it('does not touch the policy when the chief email is already required', async () => {
    const { onRequiredChange } = setup({ requiredKinds: ['chief_training_escalation'] });
    await userEvent.click(screen.getByRole('switch', { name: "Chief's escalation" }));
    expect(onRequiredChange).not.toHaveBeenCalled();
  });

  it('sends a preview and shows what the server said', async () => {
    setup();
    await userEvent.click(screen.getAllByRole('button', { name: 'Send me a preview' })[0] as HTMLElement);
    expect(mockPreview).toHaveBeenCalledWith('member_summary');
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Preview sent to you@example.com.'));
  });

  it('a preview with nothing to send is reported, not celebrated', async () => {
    mockPreview.mockResolvedValue({ sent: false, detail: "Nobody would be on this month's escalation." });
    setup();
    await userEvent.click(screen.getAllByRole('button', { name: 'Send me a preview' })[2] as HTMLElement);
    expect(mockPreview).toHaveBeenCalledWith('chief_escalation');
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Nobody would be on this month's escalation."));
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('lists the requirements that escalate, or says there are none', () => {
    setup();
    expect(screen.getByText('None yet — set a limit on a requirement')).toBeInTheDocument();
  });

  it('names each requirement that escalates with its limit', () => {
    setup({ escalatingRequirements: [{ name: 'CPR / BLS', days: 30 }] });
    expect(screen.getByText('CPR / BLS (30 days)')).toBeInTheDocument();
  });

  it('lists two requirements that share a name as two entries', () => {
    // App review B18 pass 9 (TR2-53): requirement names are not unique, and
    // the badges were keyed by name, which React reports and may mis-render.
    const consoleError = vi.spyOn(console, 'error');
    try {
      setup({
        escalatingRequirements: [
          { name: 'Annual SCBA Fit Test', days: 30 },
          { name: 'Annual SCBA Fit Test', days: 60 },
        ],
      });
      expect(screen.getByText('Annual SCBA Fit Test (30 days)')).toBeInTheDocument();
      expect(screen.getByText('Annual SCBA Fit Test (60 days)')).toBeInTheDocument();
      const keyWarnings = consoleError.mock.calls.filter((call) =>
        call.some((arg) => typeof arg === 'string' && arg.includes('same key'))
      );
      expect(keyWarnings).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('adds a position to the officer report', async () => {
    const { onChange } = setup();
    const group = screen.getByRole('group', { name: 'Training officer report positions' });
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Captain' }));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_MONTHLY_EMAILS,
      officerReport: { ...DEFAULT_MONTHLY_EMAILS.officerReport, positions: ['training_officer', 'captain'] },
    });
  });

  it('keeps the last position, since an empty list would fall back to the default', () => {
    setup();
    const group = screen.getByRole('group', { name: 'Training officer report positions' });
    expect(within(group).getByRole('checkbox', { name: 'Training Officer' })).toBeDisabled();
  });

  it('shows a stored position the department list does not name', () => {
    setup();
    const group = screen.getByRole('group', { name: "Chief's escalation positions" });
    expect(within(group).getByRole('checkbox', { name: 'Chief' })).toBeChecked();
  });

  it('changes how far the summary looks ahead', async () => {
    const { onChange } = setup();
    const box = screen.getByLabelText(/Expiring soon.* looks ahead/);
    await userEvent.clear(box);
    await userEvent.type(box, '60');
    expect(onChange).toHaveBeenLastCalledWith({
      ...DEFAULT_MONTHLY_EMAILS,
      memberSummary: { ...DEFAULT_MONTHLY_EMAILS.memberSummary, expiringWithinDays: 60 },
    });
  });

  it('offers only the member summary preview without training.manage', async () => {
    // The officer and chief emails name members' compliance, which needs
    // training.manage (owner decision 2026-12-10).
    setup({ canPreviewNamedReports: false });
    const buttons = screen.getAllByRole('button', { name: 'Send me a preview' });
    expect(buttons.map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, true, true]);
    expect(screen.getAllByText('Previewing this email needs training management access')).toHaveLength(2);

    await userEvent.click(buttons[0] as HTMLElement);
    expect(mockPreview).toHaveBeenCalledWith('member_summary');
  });
});

describe('reachesNobody', () => {
  const options = [
    { key: 'training_officer', label: 'Training Officer', holders: 2, offices: ['training_officer'] },
    { key: 'fire_chief', label: 'Fire Chief', holders: 0, offices: ['chief'] },
    { key: 'chief', label: 'Chief', holders: 0, offices: ['chief'] },
    { key: 'captain', label: 'Captain', holders: 1, offices: [] },
  ];

  it('is true when every position an office key expands to is empty', () => {
    expect(reachesNobody(['chief'], options)).toBe(true);
  });

  it('is false when one selected position has a holder', () => {
    expect(reachesNobody(['chief', 'captain'], options)).toBe(false);
  });

  it('is true for a key that names no position at all', () => {
    expect(reachesNobody(['quartermaster'], options)).toBe(true);
  });

  it('says nothing without a position list or a count', () => {
    expect(reachesNobody(['chief'], [])).toBe(false);
    expect(reachesNobody(['captain'], [{ key: 'captain', label: 'Captain' }])).toBe(false);
  });
});
