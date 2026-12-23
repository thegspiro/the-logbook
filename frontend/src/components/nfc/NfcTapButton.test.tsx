import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { NfcTapButton } from './NfcTapButton';

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

let readers: FakeNDEFReader[] = [];

/** A reading event as the browser delivers it: a real Event carrying the tag. */
const readingEvent = (serialNumber: string, records: NDEFRecord[]): NDEFReadingEvent =>
  Object.assign(new Event('reading'), { serialNumber, message: { records } });

class FakeNDEFReader {
  onreading: ((event: NDEFReadingEvent) => void) | null = null;
  onreadingerror: ((event: Event) => void) | null = null;

  constructor() {
    readers.push(this);
  }

  signal: AbortSignal | undefined;

  scan(options?: { signal?: AbortSignal }) {
    this.signal = options?.signal;
    return Promise.resolve();
  }
  write() {
    return Promise.resolve();
  }
  makeReadOnly() {
    return Promise.resolve();
  }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return true;
  }

  emitUrl(value: string) {
    const bytes = new TextEncoder().encode(value);
    this.onreading?.(readingEvent('00:11:22', [{ recordType: 'url', data: new DataView(bytes.buffer) }]));
  }
}

function renderButton() {
  return render(
    <MemoryRouter>
      <NfcTapButton />
    </MemoryRouter>
  );
}

beforeEach(() => {
  readers = [];
  mockNavigate.mockClear();
  vi.restoreAllMocks();
  (window as { NDEFReader?: unknown }).NDEFReader = FakeNDEFReader;
});

afterEach(() => {
  delete (window as { NDEFReader?: unknown }).NDEFReader;
});

describe('NfcTapButton', () => {
  it('renders nothing when Web NFC is unavailable', () => {
    delete (window as { NDEFReader?: unknown }).NDEFReader;
    const { container } = renderButton();
    expect(container).toBeEmptyDOMElement();
  });

  it('opens the scan dialog and arms the reader on click', async () => {
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: /tap tag/i }));

    expect(await screen.findByText(/hold the back of your phone/i)).toBeInTheDocument();
    expect(readers).toHaveLength(1);
  });

  it('says only what went wrong when the reader will not start', async () => {
    vi.spyOn(FakeNDEFReader.prototype, 'scan').mockRejectedValue(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    );
    const user = userEvent.setup();
    renderButton();

    await user.click(screen.getByRole('button', { name: /tap tag/i }));

    expect(await screen.findByText(/NFC permission was denied/)).toBeInTheDocument();
    expect(screen.queryByText('Starting NFC…')).not.toBeInTheDocument();
  });

  it('navigates to the check-in route when a valid tag is tapped', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: /tap tag/i }));
    await waitFor(() => expect(readers).toHaveLength(1));

    readers[0]?.emitUrl(`${window.location.origin}/events/abc123/check-in`);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/events/abc123/check-in'));
    await waitFor(() => expect(screen.queryByText(/hold the back of your phone/i)).not.toBeInTheDocument());
    // No armed radio may survive behind the closed dialog.
    expect(readers[0]?.signal?.aborted).toBe(true);
  });

  it.each([
    ['admin hours clock-in', '/admin-hours/cat-9/clock-in', '/admin-hours/cat-9/clock-in'],
    ['apparatus shift check-in', '/scheduling/checkin?apparatus=eng-4', '/scheduling/checkin?apparatus=eng-4'],
  ])('routes a %s tag to its own module', async (_label, tagPath, expected) => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: /tap tag/i }));
    await waitFor(() => expect(readers).toHaveLength(1));

    readers[0]?.emitUrl(`${window.location.origin}${tagPath}`);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(expected));
  });

  it('rejects an off-origin tag, keeps scanning, and does not navigate', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: /tap tag/i }));
    await waitFor(() => expect(readers).toHaveLength(1));

    readers[0]?.emitUrl('https://evil.example.com/events/abc123/check-in');

    expect(await screen.findByText(/does not open anything in this app/i)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    // The dialog stays open so the member can try another tag.
    expect(screen.getByText(/hold the back of your phone/i)).toBeInTheDocument();
  });

  it('disarms the radio when the dialog is closed', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: /tap tag/i }));
    await waitFor(() => expect(readers).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: /close/i }));

    await waitFor(() => expect(readers[0]?.signal?.aborted).toBe(true));
    expect(screen.queryByText(/hold the back of your phone/i)).not.toBeInTheDocument();
  });

  it('recovers after an unrecognized tag when a valid one follows', async () => {
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole('button', { name: /tap tag/i }));
    await waitFor(() => expect(readers).toHaveLength(1));

    readers[0]?.emitUrl('https://evil.example.com/events/abc123/check-in');
    expect(await screen.findByText(/does not open anything in this app/i)).toBeInTheDocument();

    readers[0]?.emitUrl(`${window.location.origin}/events/good-id/check-in`);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/events/good-id/check-in'));
  });

  // On My Admin Hours the tap is the point of the page, so the label shows on
  // a phone too; elsewhere it stays an icon beside other header actions.
  it('shows a caller-supplied label instead of the default', () => {
    render(
      <MemoryRouter>
        <NfcTapButton label="Tap a tag to clock in" className="self-start" />
      </MemoryRouter>
    );
    const button = screen.getByRole('button', { name: 'Tap a tag to clock in' });
    expect(button).toHaveClass('self-start');
    expect(screen.queryByText('Tap Tag')).not.toBeInTheDocument();
  });
});
