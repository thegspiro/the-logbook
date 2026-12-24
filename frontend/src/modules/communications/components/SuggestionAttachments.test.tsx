import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import SuggestionAttachments from './SuggestionAttachments';
import type { SuggestionAttachment } from '../types/suggestions';

describe('SuggestionAttachments', () => {
  const createObjectURL = vi.fn();
  const revokeObjectURL = vi.fn();
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

  beforeEach(() => {
    createObjectURL.mockReset();
    createObjectURL.mockReturnValue('blob:late');
    revokeObjectURL.mockReset();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  });

  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
  });

  it('keeps no screenshot in memory when it arrives after the submission is closed', async () => {
    let arrive: (blob: Blob) => void = () => undefined;
    const load = () => new Promise<Blob>((resolve) => (arrive = resolve));
    const attachments = [{ id: 'a1', fileName: 'door.webp' } as SuggestionAttachment];
    const { unmount } = render(<SuggestionAttachments attachments={attachments} load={load} />);

    unmount();
    await act(async () => {
      arrive(new Blob(['x']));
      await Promise.resolve();
    });

    expect(createObjectURL.mock.calls.length).toBe(revokeObjectURL.mock.calls.length);
  });
});
