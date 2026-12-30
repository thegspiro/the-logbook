import type { KnowledgeHighlightUnit, KnowledgePoint, KnowledgeZone } from '@/types/knowledgeTest';
import { isSafeExternalUrl } from '@/utils/safeUrl';

export function HotspotAnswer({
  image,
  points,
  max,
  change,
}: {
  image: string | null;
  points: KnowledgePoint[];
  max: number;
  change: (points: KnowledgePoint[]) => void;
}) {
  if (!isSafeExternalUrl(image) || !image) return <p>Question image unavailable.</p>;
  return (
    <div className="space-y-2">
      <p>Place up to {max} markers. You can also enter percentage coordinates below.</p>
      <div className="relative w-fit max-w-full">
        <img src={image} alt="Question reference" className="block max-h-96 max-w-full" />
        <button
          type="button"
          className="absolute inset-0 cursor-crosshair"
          disabled={points.length >= max}
          aria-label="Place marker on image"
          onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            if (!event.detail || !bounds.width || !bounds.height) return;
            const clamp = (n: number) => Math.max(0, Math.min(1, n));
            change([
              ...points,
              {
                x: clamp((event.clientX - bounds.left) / bounds.width),
                y: clamp((event.clientY - bounds.top) / bounds.height),
              },
            ]);
          }}
        />
        {points.map((point, index) => (
          <span
            key={index}
            aria-hidden="true"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-700 px-2 text-white"
            style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
          >
            {index + 1}
          </span>
        ))}
      </div>
      {points.map((point, index) => (
        <div key={index} className="flex flex-wrap items-end gap-2">
          {(['x', 'y'] as const).map((axis) => (
            <label key={axis} className="w-28">
              <span className="form-label">
                Marker {index + 1} {axis.toUpperCase()} %
              </span>
              <input
                inputMode="decimal"
                type="number"
                className="form-input"
                min={0}
                max={100}
                step="any"
                value={Number((point[axis] * 100).toFixed(3))}
                onChange={(event) => {
                  const value = event.target.valueAsNumber;
                  if (Number.isFinite(value) && value >= 0 && value <= 100)
                    change(points.map((old, i) => (i === index ? { ...old, [axis]: value / 100 } : old)));
                }}
              />
            </label>
          ))}
          <button type="button" className="btn-secondary" onClick={() => change(points.filter((_, i) => i !== index))}>
            Remove marker {index + 1}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn-secondary"
        disabled={points.length >= max}
        onClick={() => change([...points, { x: 0.5, y: 0.5 }])}
      >
        Add marker
      </button>
    </div>
  );
}

export function ZoneImage({ image, zones }: { image: string | null; zones: KnowledgeZone[] }) {
  if (!isSafeExternalUrl(image) || !image) return <p>Question image unavailable.</p>;
  return (
    <div className="relative w-fit max-w-full">
      <img src={image} alt="Question reference with numbered zones" className="block max-h-96 max-w-full" />
      {zones.map((zone, index) => (
        <span
          key={zone.id}
          aria-hidden="true"
          className="absolute border-2 border-blue-600 bg-blue-600/20"
          style={{
            left: `${zone.x * 100}%`,
            top: `${zone.y * 100}%`,
            width: `${zone.width * 100}%`,
            height: `${zone.height * 100}%`,
          }}
        >
          <span className="bg-blue-700 px-1 text-white">{index + 1}</span>
        </span>
      ))}
    </div>
  );
}

export function HighlightAnswer({
  passage,
  units,
  selected,
  change,
}: {
  passage: string;
  units: KnowledgeHighlightUnit[];
  selected: string[];
  change: (ids: string[]) => void;
}) {
  const chars = Array.from(passage);
  return (
    <p className="break-words whitespace-pre-wrap">
      {units.map((unit, index) => {
        const active = selected.includes(unit.id);
        return (
          <span key={unit.id}>
            {chars.slice(units[index - 1]?.end ?? 0, unit.start).join('')}
            <button
              type="button"
              aria-pressed={active}
              className={active ? 'rounded bg-amber-300 text-slate-950' : 'hover:bg-theme-surface-hover rounded'}
              onClick={() => change(active ? selected.filter((id) => id !== unit.id) : [...selected, unit.id])}
            >
              {unit.text}
            </button>
          </span>
        );
      })}
      {chars.slice(units[units.length - 1]?.end ?? 0).join('')}
    </p>
  );
}
