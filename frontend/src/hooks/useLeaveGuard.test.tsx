import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link } from 'react-router';
import { renderWithRouter } from '../test/utils';
import { useLeaveGuard } from './useLeaveGuard';

const Page = () => (
  <div onClickCapture={useLeaveGuard(true)}>
    <a href="#a-field">Jump to a field</a>
    <Link to="/elsewhere#a-field">Leave</Link>
  </div>
);

describe('useLeaveGuard with unsaved changes', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/editor?page=one');
  });

  it('lets a jump within the page through', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Page />);
    await user.click(screen.getByRole('link', { name: 'Jump to a field' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before a link to another page', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Page />);
    await user.click(screen.getByRole('link', { name: 'Leave' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Discard unsaved changes?');
    expect(window.location.pathname).toBe('/editor');
  });
});
