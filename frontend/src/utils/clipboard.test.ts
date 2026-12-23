import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { copyToClipboard } from './clipboard';

const setClipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true });

describe('copyToClipboard', () => {
  const execCommand = vi.fn();

  beforeEach(() => {
    execCommand.mockReset();
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
  });

  afterEach(() => setClipboard(undefined));

  it('copies without the clipboard API, which an http:// address does not have', async () => {
    setClipboard(undefined);
    execCommand.mockReturnValue(true);

    await copyToClipboard('aaaaa-bbbbb');

    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('rejects when the browser refuses both ways, so no caller says "copied"', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    execCommand.mockReturnValue(false);

    await expect(copyToClipboard('aaaaa-bbbbb')).rejects.toThrow();
  });
});

/**
 * `void navigator.clipboard.writeText(x)` followed by "Copied" reports success
 * whatever happened: on a plain http:// address there is no clipboard API, and
 * a browser may refuse the write. For recovery codes shown once, a member who
 * believed it lost them.
 */
describe('copy buttons', () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });

  it('never discard the result of a copy', () => {
    const root = join(process.cwd(), 'src');
    const offenders = sources(root).filter((path) =>
      /void navigator\.clipboard\??\s*\??\.writeText\([^;]*\);/.test(
        readFileSync(path, 'utf8').replace(/void navigator\.clipboard\s*\?\.writeText\(\w+\)\s*\.then/g, '')
      )
    );

    expect(offenders.map((path) => path.slice(root.length + 1))).toEqual([]);
  });
});
