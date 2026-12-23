import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SweepNotices, type SweepNoticesProps } from './SweepNotices';

const setup = (over: Partial<SweepNoticesProps>) => {
  const props: SweepNoticesProps = {
    revision: null,
    onDismissRevision: vi.fn(),
    outcome: null,
    onRetry: vi.fn(),
    syncing: false,
    ...over,
  };
  return { props, ...render(<SweepNotices {...props} />) };
};

describe('SweepNotices', () => {
  it('takes no room when there is nothing to say', () => {
    expect(setup({}).container).toBeEmptyDOMElement();
  });

  it('names the items a changed checklist needs answered again', async () => {
    const user = userEvent.setup();
    const { props } = setup({ revision: { restored: 1, changed: ['Radio', 'Mask'] } });
    expect(screen.getByRole('region', { name: 'Checklist updated' })).toHaveTextContent(
      '1 answer was kept. 2 changed items must be checked again: Radio, Mask.'
    );
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    expect(props.onDismissRevision).toHaveBeenCalledTimes(1);
  });

  it('says photos are still waiting after a submit, and offers to send them', async () => {
    const user = userEvent.setup();
    const { props } = setup({ outcome: { status: 'evidence_pending', photoCount: 2 } });
    expect(screen.getByRole('status')).toHaveTextContent('2 photos are saved here');
    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps a refused submit on screen with its reason', () => {
    setup({ outcome: { status: 'failed', message: 'The shift is closed.' } });
    expect(screen.getByRole('status')).toHaveTextContent('The check was not submitted. The shift is closed.');
  });
});
