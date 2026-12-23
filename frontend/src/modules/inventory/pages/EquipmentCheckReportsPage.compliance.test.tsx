/**
 * The compliance tab shows expected and missed checks (EC-11).
 *
 * Both numbers are the server's: one expected check per shift per applicable
 * checklist, the fleet board's rule. They used to be hardcoded to zero.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';
import type { ComplianceReport } from '../types/equipmentCheck';

const mockGetReport = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getEquipmentComplianceReport: (...a: unknown[]) => mockGetReport(...a) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import EquipmentCheckReportsPage from './EquipmentCheckReportsPage';

const report = (overrides: Partial<ComplianceReport> = {}): ComplianceReport => ({
  totalChecks: 1,
  passRate: 100,
  overdueCount: 2,
  avgItemsPerCheck: 1,
  apparatus: [
    {
      apparatusId: 'e1',
      apparatusName: 'E-1',
      checksCompleted: 1,
      checksExpected: 3,
      checksMissed: 2,
      passCount: 1,
      failCount: 0,
      hasDeficiency: false,
      hasChecklist: true,
    },
  ],
  members: [],
  ...overrides,
});

describe('EquipmentCheckReportsPage compliance tab', () => {
  beforeEach(() => {
    mockGetReport.mockReset();
    mockGetReport.mockResolvedValue(report());
  });

  it('shows each unit against what was expected, and the missed total', async () => {
    renderWithRouter(<EquipmentCheckReportsPage />);

    expect(await screen.findByText('1 of 3 expected')).toBeInTheDocument();
    // The unit's own missed count, and the department total in the summary.
    expect(within(screen.getByRole('region', { name: 'Apparatus' })).getByText(/2 missed/)).toBeInTheDocument();
    expect(within(screen.getByTestId('compliance-summary')).getByText('2 missed')).toBeInTheDocument();
  });

  // EC2-32: a failed load showed the toolbar alone, with no word of it.
  it('says the compliance report could not be loaded', async () => {
    mockGetReport.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<EquipmentCheckReportsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Server error');
  });

  it('shows a plain count when nothing was expected', async () => {
    mockGetReport.mockResolvedValue(
      report({
        overdueCount: 0,
        apparatus: [
          {
            apparatusId: 'e1',
            apparatusName: 'E-1',
            checksCompleted: 0,
            checksExpected: 0,
            checksMissed: 0,
            passCount: 0,
            failCount: 0,
            hasDeficiency: false,
            hasChecklist: false,
          },
        ],
      })
    );
    renderWithRouter(<EquipmentCheckReportsPage />);

    expect(await screen.findByText('No checklist applies')).toBeInTheDocument();
    expect(screen.queryByText(/expected/)).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Apparatus' })).queryByText(/missed/)).not.toBeInTheDocument();
  });
  // EC2-12: anything but pass read as a red "Fail", and the backend reports an
  // incomplete check's status as it is.
  it('labels an incomplete last check as incomplete, not failed', async () => {
    const base = report();
    mockGetReport.mockResolvedValue(
      report({ apparatus: base.apparatus.map((a) => ({ ...a, lastStatus: 'incomplete' })) })
    );
    renderWithRouter(<EquipmentCheckReportsPage />);

    const unit = within(await screen.findByRole('region', { name: 'Apparatus' }));
    expect(await unit.findByText('Incomplete')).toBeInTheDocument();
    expect(unit.queryByText('Fail')).not.toBeInTheDocument();
  });

  it('rates only the finished checks, and gives no rate when there are none', async () => {
    mockGetReport.mockResolvedValue(
      report({
        totalChecks: 3,
        passRate: null,
        members: [
          { userId: 'a', userName: 'Ada', checksCompleted: 2, passCount: 1, failCount: 0 },
          { userId: 'b', userName: 'Ben', checksCompleted: 1, passCount: 0, failCount: 0 },
        ],
      })
    );
    renderWithRouter(<EquipmentCheckReportsPage />);

    expect(await screen.findByTestId('compliance-summary')).toHaveTextContent(/^No finished checks/);
    const members = within(screen.getByRole('region', { name: 'Members' })).getAllByRole('listitem');
    expect(members[0]).toHaveTextContent(/100%$/);
    expect(members[1]).toHaveTextContent(/—$/);
  });

  it('does not call a unit never checked because this period holds no check', async () => {
    renderWithRouter(<EquipmentCheckReportsPage />);

    expect(await screen.findByText('Not checked in this period')).toBeInTheDocument();
  });
});
