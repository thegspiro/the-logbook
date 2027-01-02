import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { OutsideDatabaseOverview, OutsideTable } from '../../../modules/integrations/types/outsideDatabase';

const getStatus = vi.fn();
const look = vi.fn();
const lookAtTable = vi.fn();
const getHours = vi.fn();
const getSignups = vi.fn();
const listConflicts = vi.fn();

vi.mock('../../../modules/integrations/services/outsideDatabaseApi', () => ({
  outsideDatabaseService: {
    getStatus: (...args: unknown[]) => getStatus(...args) as unknown,
    look: (...args: unknown[]) => look(...args) as unknown,
    lookAtTable: (...args: unknown[]) => lookAtTable(...args) as unknown,
    getHours: (...args: unknown[]) => getHours(...args) as unknown,
    getSignups: (...args: unknown[]) => getSignups(...args) as unknown,
    listConflicts: (...args: unknown[]) => listConflicts(...args) as unknown,
  },
}));

import OutsideDatabasePage from './OutsideDatabasePage';

const column = (name: string, extra: Partial<OutsideTable['columns'][number]> = {}) => ({
  name,
  column_type: 'varchar(40)',
  nullable: true,
  primary_key: false,
  comment: '',
  readable: true,
  sample_hidden: false,
  ...extra,
});

const members: OutsideTable = {
  name: 'members',
  is_view: false,
  estimated_rows: 42,
  comment: '',
  columns: [
    column('first_name'),
    column('ssn', { sample_hidden: true }),
    column('photo', { readable: false }),
    column('nickname'),
  ],
};

const overview: OutsideDatabaseOverview = {
  server_version: '8.0.40',
  seen_as: '203.0.113.9',
  write_access: 'none',
  tables: [members],
  tables_truncated: false,
  suggested_hours: null,
  suggested_signups: null,
};

describe('OutsideDatabasePage', () => {
  beforeEach(() => {
    getStatus.mockReset();
    look.mockReset();
    lookAtTable.mockReset();
    getHours.mockReset();
    getHours.mockResolvedValue({ pull: null });
    getSignups.mockReset();
    getSignups.mockResolvedValue({ pull: null });
    listConflicts.mockReset();
    listConflicts.mockResolvedValue({ total: 0, conflicts: [] });
    getStatus.mockResolvedValue({
      connected: true,
      host: 'db.example.org',
      port: 3306,
      database: 'rescue_app',
      username: 'reader',
      tls_mode: 'verify',
    });
    look.mockResolvedValue(overview);
    lookAtTable.mockResolvedValue({
      table: members,
      row_count: 40,
      row_count_capped: false,
      rows: [
        { first_name: 'Ann', ssn: '(hidden)', nickname: null },
        { first_name: 'Bo', ssn: null, nickname: null },
      ],
    });
  });

  it('points to the Integrations page when nothing is connected', async () => {
    getStatus.mockResolvedValue({
      connected: false,
      host: null,
      port: null,
      database: null,
      username: null,
      tls_mode: null,
    });
    renderWithRouter(<OutsideDatabasePage />);
    expect(await screen.findByRole('link', { name: 'Go to Integrations' })).toHaveAttribute('href', '/integrations');
    expect(screen.queryByRole('button', { name: 'Look inside' })).not.toBeInTheDocument();
  });

  it('asks the other server nothing until the button is pressed', async () => {
    renderWithRouter(<OutsideDatabasePage />);
    await screen.findByRole('button', { name: 'Look inside' });
    expect(look).not.toHaveBeenCalled();
  });

  it('lists the tables and puts the address the server saw into the steps', async () => {
    const user = userEvent.setup();
    renderWithRouter(<OutsideDatabasePage />);
    await user.click(await screen.findByRole('button', { name: 'Look inside' }));
    expect(await screen.findByRole('button', { name: /members.*About 42 rows.*4 columns/ })).toBeInTheDocument();
    expect(screen.getByText(/GRANT SELECT ON `rescue_app`/)).toHaveTextContent("'logbook_reader'@'203.0.113.9'");
    expect(screen.queryByText(/This login can also change/)).not.toBeInTheDocument();
  });

  it('shows what each column holds, without hidden or unreadable values', async () => {
    const user = userEvent.setup();
    renderWithRouter(<OutsideDatabasePage />);
    await user.click(await screen.findByRole('button', { name: 'Look inside' }));
    await user.click(await screen.findByRole('button', { name: /^members/ }));
    expect(await screen.findByText('Ann · Bo')).toBeInTheDocument();
    expect(screen.getByText(/Filled in, hidden here/)).toBeInTheDocument();
    expect(screen.getByText(/Not read/)).toBeInTheDocument();
    expect(screen.getByText('Empty')).toBeInTheDocument();
    expect(lookAtTable).toHaveBeenCalledWith('members');
  });

  it('warns about a login that can write', async () => {
    look.mockResolvedValue({ ...overview, write_access: 'can_write' });
    const user = userEvent.setup();
    renderWithRouter(<OutsideDatabasePage />);
    await user.click(await screen.findByRole('button', { name: 'Look inside' }));
    expect(await screen.findByText(/This login can also change the other database/)).toBeInTheDocument();
  });

  it('shows the reason a connection failed', async () => {
    look.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed',
      response: { status: 400, data: { detail: 'Nothing answered at db.example.org port 3306.' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<OutsideDatabasePage />);
    await user.click(await screen.findByRole('button', { name: 'Look inside' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Nothing answered at db.example.org'));
  });
});
