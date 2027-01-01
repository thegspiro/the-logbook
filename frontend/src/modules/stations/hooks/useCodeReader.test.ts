import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pressKeys } from '../../../test/readerKeys';
import { useCodeReader } from './useCodeReader';

const onCode = vi.fn(() => true);

describe('useCodeReader', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    onCode.mockClear();
  });

  it('keeps a code whole when the page is too busy to hear it as it is read', () => {
    renderHook(() => useCodeReader(true, onCode));
    // Each key reaches the page half a second after the last.
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 500));
    expect(pressKeys(document.body, 'INV-0042', 10)).toBe(false);
    expect(onCode).toHaveBeenCalledExactlyOnceWith('INV-0042');
  });

  it.each(['checkbox', 'radio', 'button'])('hears a code after a %s was tapped', (type) => {
    renderHook(() => useCodeReader(true, onCode));
    const box = document.body.appendChild(Object.assign(document.createElement('input'), { type }));
    pressKeys(box, 'INV-0042', 10);
    box.remove();
    expect(onCode).toHaveBeenCalledExactlyOnceWith('INV-0042');
  });

  it.each(['text', 'search', 'number', 'date'])('leaves a code read into a %s box to it', (type) => {
    renderHook(() => useCodeReader(true, onCode));
    const box = document.body.appendChild(Object.assign(document.createElement('input'), { type }));
    expect(pressKeys(box, 'INV-0042', 10)).toBe(true);
    box.remove();
    expect(onCode).not.toHaveBeenCalled();
  });

  it('keeps a code from a control that acts on Enter and space itself', () => {
    renderHook(() => useCodeReader(true, onCode));
    const pressed = vi.fn();
    const control = document.body.appendChild(document.createElement('div'));
    control.addEventListener('keydown', ({ key }) => {
      if (key === 'Enter' || key === ' ') pressed(key);
    });
    pressKeys(control, 'INV 0042', 10);
    expect(onCode).toHaveBeenCalledExactlyOnceWith('INV 0042');
    expect(pressed).not.toHaveBeenCalled();

    // Pressed by a person, it still acts.
    pressKeys(control, ' ', 200);
    control.remove();
    expect(pressed.mock.calls).toEqual([[' '], ['Enter']]);
  });

  it('takes nothing from a person typing, however quickly the page hears it', () => {
    renderHook(() => useCodeReader(true, onCode));
    expect(pressKeys(document.body, 'INV-0042', 200)).toBe(true);
    expect(onCode).not.toHaveBeenCalled();
  });
});
