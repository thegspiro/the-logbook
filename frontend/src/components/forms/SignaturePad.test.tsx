import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SignaturePad from './SignaturePad';

const pen = {
  fillRect: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
};

const renderPad = () => {
  const onChange = vi.fn();
  render(
    <>
      <span id="q">Signature</span>
      <SignaturePad labelledBy="q" value="" onChange={onChange} className="" />
    </>
  );
  const canvas = screen.getByTestId('signature-canvas');
  return { canvas, onChange };
};

describe('SignaturePad', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as unknown as null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,ink');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a drawn signature', () => {
    const { canvas, onChange } = renderPad();
    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5 });
    fireEvent.mouseMove(canvas, { clientX: 30, clientY: 20 });
    fireEvent.mouseUp(canvas);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('data:image/png;base64,ink');
  });

  it('does not take a tap that drew nothing for a signature', () => {
    const { canvas, onChange } = renderPad();
    fireEvent.mouseDown(canvas, { clientX: 5, clientY: 5 });
    fireEvent.mouseUp(canvas);
    fireEvent.touchStart(canvas, { touches: [{ clientX: 5, clientY: 5 }] });
    fireEvent.touchEnd(canvas);

    expect(onChange).not.toHaveBeenCalled();
  });
});
