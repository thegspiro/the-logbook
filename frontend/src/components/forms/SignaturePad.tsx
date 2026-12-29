/**
 * The signature question on every form page. The value is a PNG data URL.
 *
 * Drawn in dark ink on white whatever the theme: the picture is filed as a
 * document and opened on its own, where the pale ink of dark mode on a clear
 * background was invisible.
 */

import { useCallback, useEffect, useRef } from 'react';
import { Trash2 } from 'lucide-react';

const INK = '#1f2937';
const PAPER = '#ffffff';

interface SignaturePadProps {
  /** Id of the element naming the question. */
  labelledBy: string;
  value: string;
  onChange: (dataUrl: string) => void;
  className: string;
  disabled?: boolean;
}

function clearToPaper(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

const SignaturePad = ({ labelledBy, value, onChange, className, disabled = false }: SignaturePadProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const hasInkRef = useRef(false);

  const getPoint = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ('touches' in e) {
      const touch = e.touches[0];
      if (!touch) return { x: 0, y: 0 };
      return { x: (touch.clientX - rect.left) * scaleX, y: (touch.clientY - rect.top) * scaleY };
    }
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  }, []);

  const startDrawing = (e: React.MouseEvent | React.TouchEvent) => {
    if (disabled) return;
    e.preventDefault();
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    isDrawingRef.current = true;
    hasInkRef.current = false;
    const pt = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!isDrawingRef.current || disabled) return;
    e.preventDefault();
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    hasInkRef.current = true;
  };

  const stopDrawing = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    // A tap draws nothing, and a blank picture is not a signature.
    if (!hasInkRef.current) return;
    const canvas = canvasRef.current;
    if (canvas) onChange(canvas.toDataURL('image/png'));
  };

  // Set the pen up and put back a signature drawn before this mounted.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    clearToPaper(canvas, ctx);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (value) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0);
      img.src = value;
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the canvas is the state after mount; redrawing on each stroke would restart it

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) clearToPaper(canvas, ctx);
    onChange('');
  };

  return (
    <div role="group" aria-labelledby={labelledBy}>
      <div className={`${className} relative overflow-hidden p-0`}>
        <canvas
          ref={canvasRef}
          data-testid="signature-canvas"
          width={560}
          height={160}
          className="h-40 w-full cursor-crosshair touch-none"
          onMouseDown={startDrawing}
          onMouseMove={draw}
          onMouseUp={stopDrawing}
          onMouseLeave={stopDrawing}
          onTouchStart={startDrawing}
          onTouchMove={draw}
          onTouchEnd={stopDrawing}
        />
      </div>
      <div className="mt-2 flex items-center justify-between">
        <p className="text-theme-text-muted text-xs">Draw your signature above</p>
        {value && (
          <button
            type="button"
            onClick={handleClear}
            disabled={disabled}
            className="text-theme-text-muted mobile-touch-target flex items-center gap-1 px-2 text-xs hover:text-red-700 disabled:opacity-50 dark:hover:text-red-400"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        )}
      </div>
    </div>
  );
};

export default SignaturePad;
