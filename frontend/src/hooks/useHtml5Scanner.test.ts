import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useHtml5Scanner } from './useHtml5Scanner';

/**
 * These run the real html5-qrcode. The screens that use the hook mock it, and a
 * mock accepted a camera target the library itself refuses, so scanning was
 * broken on every device whose camera is not labelled as a rear one while their
 * tests passed.
 */
describe('useHtml5Scanner with the real library', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const getUserMedia = vi.fn();
  const enumerateDevices = vi.fn();
  let viewport: HTMLDivElement;

  beforeEach(() => {
    getUserMedia.mockReset();
    enumerateDevices.mockReset();
    // The first request is the library asking permission to list the cameras.
    getUserMedia.mockResolvedValueOnce({ getVideoTracks: () => [], getTracks: () => [] });
    // Far enough: the second request is the one that carries the camera target.
    getUserMedia.mockRejectedValue(new DOMException('no picture in jsdom', 'NotReadableError'));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, enumerateDevices },
    });
    vi.stubGlobal('isSecureContext', true);
    viewport = document.createElement('div');
    viewport.id = 'scanner-viewport';
    document.body.append(viewport);
  });

  afterEach(() => {
    viewport.remove();
    vi.unstubAllGlobals();
    if (original) Object.defineProperty(navigator, 'mediaDevices', original);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  const start = async () => {
    const { result } = renderHook(() =>
      useHtml5Scanner({
        viewportId: 'scanner-viewport',
        scanConfig: { fps: 10, qrbox: { width: 250, height: 150 } },
        onScan: vi.fn(),
      })
    );
    await act(async () => {
      await result.current.startScanner().catch(() => undefined);
    });
  };

  it('asks for the rear camera when no camera says it is one', async () => {
    enumerateDevices.mockResolvedValue([{ kind: 'videoinput', deviceId: 'webcam', label: 'Integrated Webcam' }]);

    await start();

    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: { facingMode: 'environment' } });
  });

  it('asks for the camera labelled as the rear one', async () => {
    enumerateDevices.mockResolvedValue([
      { kind: 'videoinput', deviceId: 'front', label: 'Front Camera' },
      { kind: 'videoinput', deviceId: 'back', label: 'Back Camera' },
    ]);

    await start();

    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: { deviceId: { exact: 'back' } } });
  });
});
