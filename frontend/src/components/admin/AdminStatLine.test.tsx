import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminStatLine from './AdminStatLine';

const CONTEXT = '124 of 142 graded members are current';

const renderLine = () =>
  render(
    <AdminStatLine
      stats={[
        { key: 'compliance', label: 'Compliance', value: '87%', context: CONTEXT },
        { key: 'expiring', label: 'Expiring', value: 3, context: 'In the next 30 days' },
        { key: 'open', label: 'Open', value: 4 },
      ]}
    />
  );

describe('AdminStatLine', () => {
  it('shows what a number covers when it is tapped, one at a time', async () => {
    const user = userEvent.setup();
    renderLine();
    const compliance = screen.getByRole('button', { name: 'Compliance 87%' });
    expect(screen.getByText(CONTEXT)).not.toBeVisible();

    await user.click(compliance);
    expect(screen.getByText(CONTEXT)).toBeVisible();
    expect(compliance).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: 'Expiring 3' }));
    expect(screen.getByText(CONTEXT)).not.toBeVisible();
    expect(screen.getByText('In the next 30 days')).toBeVisible();
  });

  it('opens from the keyboard, and describes the number either way', async () => {
    const user = userEvent.setup();
    renderLine();
    const compliance = screen.getByRole('button', { name: 'Compliance 87%' });
    expect(compliance).toHaveAccessibleDescription(CONTEXT);

    await user.tab();
    expect(compliance).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByText(CONTEXT)).toBeVisible();
  });

  it('draws a number with nothing more to say as plain text', () => {
    renderLine();
    expect(screen.queryByRole('button', { name: /Open/ })).not.toBeInTheDocument();
  });
});
