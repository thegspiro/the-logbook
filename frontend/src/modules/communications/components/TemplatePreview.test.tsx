import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TemplatePreview } from './TemplatePreview';

describe('TemplatePreview', () => {
  it('renders empty state when no preview', () => {
    render(<TemplatePreview preview={null} isPreviewing={false} onRefresh={vi.fn()} />);

    expect(screen.getByText(/press refresh to preview this template with sample data/i)).toBeInTheDocument();
  });

  it('renders loading state', () => {
    render(<TemplatePreview preview={null} isPreviewing={true} onRefresh={vi.fn()} />);

    expect(screen.getByText('Loading preview...')).toBeInTheDocument();
  });

  it('renders subject line when preview is available', () => {
    const preview = {
      subject: 'Welcome to Sample Department',
      html_body: '<!DOCTYPE html><html><body><p>Hello John</p></body></html>',
      text_body: 'Hello John',
    };

    render(<TemplatePreview preview={preview} isPreviewing={false} onRefresh={vi.fn()} />);

    expect(screen.getByText('Welcome to Sample Department')).toBeInTheDocument();
  });

  it('renders iframe for HTML preview', () => {
    const preview = {
      subject: 'Test Subject',
      html_body: '<!DOCTYPE html><html><body><p>Hello</p></body></html>',
      text_body: 'Hello',
    };

    render(<TemplatePreview preview={preview} isPreviewing={false} onRefresh={vi.fn()} />);

    expect(screen.getByTitle('Email template preview')).toBeInTheDocument();
  });

  it('calls onRefresh when refresh button is clicked', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();

    render(<TemplatePreview preview={null} isPreviewing={false} onRefresh={onRefresh} />);

    await user.click(screen.getByRole('button', { name: /refresh/i }));
    expect(onRefresh).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('has desktop/mobile/plain-text preview modes', () => {
    render(<TemplatePreview preview={null} isPreviewing={false} onRefresh={vi.fn()} />);

    expect(screen.getByTitle('Desktop preview')).toBeInTheDocument();
    expect(screen.getByTitle('Mobile preview')).toBeInTheDocument();
    // The third mode is the half of every template nobody looks at, and the
    // half that silently stops matching the HTML the first time one is edited.
    expect(screen.getByTitle('Plain-text preview')).toBeInTheDocument();
  });

  it('shows the plain-text body in text mode', async () => {
    const user = userEvent.setup();
    const preview = {
      subject: 'Test Subject',
      html_body: '<!DOCTYPE html><html><body><p>Hello</p></body></html>',
      text_body: 'Hello John, in plain text.',
    };

    render(<TemplatePreview preview={preview} isPreviewing={false} onRefresh={vi.fn()} />);
    await user.click(screen.getByTitle('Plain-text preview'));

    expect(screen.getByText('Hello John, in plain text.')).toBeInTheDocument();
    expect(screen.queryByTitle('Email template preview')).not.toBeInTheDocument();
  });

  it('says so when a template has no plain-text body at all', async () => {
    const user = userEvent.setup();
    const preview = { subject: 'S', html_body: '<html><body>x</body></html>', text_body: '' };

    render(<TemplatePreview preview={preview} isPreviewing={false} onRefresh={vi.fn()} />);
    await user.click(screen.getByTitle('Plain-text preview'));

    expect(screen.getByText(/no plain-text body/i)).toBeInTheDocument();
  });

  it('marks the pane unsaved when it is showing a draft', () => {
    // The pane renders what you are typing, so without this an admin reading
    // a correct-looking preview cannot tell whether anyone would receive it.
    const preview = { subject: 'S', html_body: '<html><body>x</body></html>', text_body: 't' };

    const { rerender } = render(
      <TemplatePreview preview={preview} isPreviewing={false} onRefresh={vi.fn()} isDirty={false} />
    );
    expect(screen.queryByText('Unsaved')).not.toBeInTheDocument();

    rerender(<TemplatePreview preview={preview} isPreviewing={false} onRefresh={vi.fn()} isDirty={true} />);
    expect(screen.getByText('Unsaved')).toBeInTheDocument();
  });

  it('disables refresh when previewing', () => {
    render(<TemplatePreview preview={null} isPreviewing={true} onRefresh={vi.fn()} />);

    const refreshBtn = screen.getByRole('button', { name: /refresh/i });
    expect(refreshBtn).toBeDisabled();
  });

  describe('previewing as a member', () => {
    const members = [{ id: 'u1', first_name: 'Sam', last_name: 'Ortiz' }];

    it('goes back to sample data when that is chosen', async () => {
      const user = userEvent.setup();
      const onRefresh = vi.fn();
      render(<TemplatePreview preview={null} isPreviewing={false} onRefresh={onRefresh} members={members} />);
      const picker = screen.getByLabelText('Preview as member');

      await user.selectOptions(picker, 'u1');
      expect(onRefresh).toHaveBeenLastCalledWith('u1');
      // Not undefined, which the page reads as "keep the member you have".
      await user.selectOptions(picker, '');
      expect(onRefresh).toHaveBeenLastCalledWith('');
    });

    it('opens on the member the page is still previewing as', () => {
      render(
        <TemplatePreview
          preview={null}
          isPreviewing={false}
          onRefresh={vi.fn()}
          members={members}
          initialMemberId="u1"
        />
      );
      expect(screen.getByLabelText('Preview as member')).toHaveValue('u1');
    });
  });

  describe('appearance switch', () => {
    const darkDoc =
      '<html><head><style data-inline="false">@media (prefers-color-scheme: dark) { body { color: #fff !important; } }</style></head><body>x</body></html>';

    afterEach(() => document.documentElement.classList.remove('dark'));

    const written = () => {
      const frame = screen.getByTitle<HTMLIFrameElement>('Email template preview');
      return frame.contentDocument?.documentElement.outerHTML ?? '';
    };

    it('starts on the app theme, not the device setting, and switches on request', async () => {
      const user = userEvent.setup();
      render(
        <TemplatePreview
          preview={{ subject: 'S', html_body: darkDoc, text_body: 't' }}
          isPreviewing={false}
          onRefresh={vi.fn()}
        />
      );

      expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
      expect(written()).toContain('@media not all');

      await user.click(screen.getByRole('button', { name: 'Dark' }));
      expect(written()).toContain('@media all');
      expect(written()).not.toContain('not all');
    });

    it('starts dark when the app is in dark mode', () => {
      document.documentElement.classList.add('dark');
      render(
        <TemplatePreview
          preview={{ subject: 'S', html_body: darkDoc, text_body: 't' }}
          isPreviewing={false}
          onRefresh={vi.fn()}
        />
      );
      expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('follows an app theme change made before the admin picks an appearance', async () => {
      render(
        <TemplatePreview
          preview={{ subject: 'S', html_body: darkDoc, text_body: 't' }}
          isPreviewing={false}
          onRefresh={vi.fn()}
        />
      );
      expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');

      act(() => document.documentElement.classList.add('dark'));

      expect(await screen.findByRole('button', { name: 'Dark', pressed: true })).toBeInTheDocument();
      // The theme change arrives from a MutationObserver, outside act(), so
      // the frame is rewritten by a passive effect that can run after the
      // button's commit. Under a loaded CI shard the synchronous read beat it.
      await waitFor(() => expect(written()).toContain('@media all'));
    });

    it('keeps an appearance the admin picked when the app theme changes', async () => {
      const user = userEvent.setup();
      render(
        <TemplatePreview
          preview={{ subject: 'S', html_body: darkDoc, text_body: 't' }}
          isPreviewing={false}
          onRefresh={vi.fn()}
        />
      );
      await user.click(screen.getByRole('button', { name: 'Light' }));

      act(() => document.documentElement.classList.add('dark'));
      await Promise.resolve();

      expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
      expect(written()).toContain('@media not all');
    });

    it('is not offered for a document with no dark rendering', () => {
      render(
        <TemplatePreview
          preview={{ subject: 'S', html_body: '<html><body>x</body></html>', text_body: 't' }}
          isPreviewing={false}
          onRefresh={vi.fn()}
        />
      );
      expect(screen.queryByRole('group', { name: 'Preview appearance' })).not.toBeInTheDocument();
    });
  });
});
