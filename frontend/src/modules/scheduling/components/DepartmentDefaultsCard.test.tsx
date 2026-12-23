import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_SETTINGS } from '../types/shiftSettings';
import { DepartmentDefaultsCard } from './DepartmentDefaultsCard';

describe('DepartmentDefaultsCard', () => {
  it('offers the two department defaults', () => {
    render(<DepartmentDefaultsCard settings={{ ...DEFAULT_SETTINGS }} onSettingsChange={vi.fn()} />);

    expect(screen.getByLabelText('Default Shift Duration (hours)')).toBeInTheDocument();
    expect(screen.getByLabelText('Default Min Staffing')).toBeInTheDocument();
    // The Overtime advisory card owns the overtime rule (2026-10-31).
    expect(screen.queryByLabelText('Overtime Threshold (hours/week)')).not.toBeInTheDocument();
  });

  // require_assignment_confirmation is stored but nothing acts on it, so a
  // switch for it would only claim an effect it does not have (pitfall #19).
  it('does not offer the assignment-confirmation switch nothing reads', () => {
    render(<DepartmentDefaultsCard settings={{ ...DEFAULT_SETTINGS }} onSettingsChange={vi.fn()} />);

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/assignment confirmation/i)).not.toBeInTheDocument();
  });

  it('says what the defaults change and where overtime is set', () => {
    render(<DepartmentDefaultsCard settings={{ ...DEFAULT_SETTINGS }} onSettingsChange={vi.fn()} />);

    expect(screen.queryByText(/Not in effect yet/)).not.toBeInTheDocument();
    expect(screen.getByText(/A new shift template starts with this length and minimum staffing/)).toBeInTheDocument();
  });
});

describe('DepartmentDefaultsCard typing', () => {
  const Harness = () => {
    const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS });
    return (
      <>
        <DepartmentDefaultsCard settings={settings} onSettingsChange={setSettings} />
        <output>{`${settings.defaultDurationHours}h, ${settings.defaultMinStaffing} crew`}</output>
      </>
    );
  };

  // A cleared box jumped back to its default, so typing 8 gave 128.
  it('takes the number typed after clearing the box', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const hours = screen.getByLabelText('Default Shift Duration (hours)');
    await user.clear(hours);
    expect(hours).toHaveValue(null);
    await user.type(hours, '8');
    const staffing = screen.getByLabelText('Default Min Staffing');
    await user.clear(staffing);
    await user.type(staffing, '3');

    expect(screen.getByText('8h, 3 crew')).toBeInTheDocument();
  });

  it('goes back to the last usable number when left blank or out of range', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const hours = screen.getByLabelText('Default Shift Duration (hours)');
    await user.clear(hours);
    await user.type(hours, '99');
    await user.tab();

    expect(hours).toHaveValue(9);
    expect(screen.getByText(/^9h/)).toBeInTheDocument();
  });
});
