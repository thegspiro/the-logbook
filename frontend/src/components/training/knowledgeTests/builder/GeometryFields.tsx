import type { KnowledgePoint, KnowledgeQuestionConfigMap, KnowledgeRegion, KnowledgeZone } from '@/types/knowledgeTest';
import { isSafeExternalUrl } from '@/utils/safeUrl';
import { ItemList, ItemSelect, NumberField, SelectField, TextField, TextItems } from './BuilderFields';
import { entryId } from './builderItems';

const origin = { x: 0.25, y: 0.25 };
const rectangle = { ...origin, width: 0.5, height: 0.5 };

function Coordinate({ label, value, change }: { label: string; value: number; change: (value: number) => void }) {
  return <NumberField label={label} value={value} change={(next) => change(next ?? NaN)} min={0} max={1} step="any" />;
}

function PointFields({ point, change }: { point: KnowledgePoint; change: (point: KnowledgePoint) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Coordinate label="X" value={point.x} change={(x) => change({ ...point, x })} />
      <Coordinate label="Y" value={point.y} change={(y) => change({ ...point, y })} />
    </div>
  );
}

function RectangleFields<T extends Omit<KnowledgeZone, 'id'>>({
  rect,
  change,
}: {
  rect: T;
  change: (rect: T) => void;
}) {
  return (
    <>
      <PointFields point={rect} change={(point) => change({ ...rect, ...point })} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Coordinate label="Width" value={rect.width} change={(width) => change({ ...rect, width })} />
        <Coordinate label="Height" value={rect.height} change={(height) => change({ ...rect, height })} />
      </div>
    </>
  );
}

function Preview({
  src,
  shape,
  onPoint,
}: {
  src: string;
  shape: KnowledgeRegion;
  onPoint: (point: KnowledgePoint) => void;
}) {
  if (!isSafeExternalUrl(src)) return null;
  const finite = (n: number) => (Number.isFinite(n) ? n : 0);
  return (
    <button
      type="button"
      aria-label="Set location on image (or use the coordinate fields)"
      className="relative block max-w-full overflow-hidden rounded-lg text-left"
      onClick={(event) => {
        if (!event.detail) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const proportion = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
        onPoint({
          x: proportion((event.clientX - bounds.left) / bounds.width),
          y: proportion((event.clientY - bounds.top) / bounds.height),
        });
      }}
    >
      <img src={src} alt="Question reference" className="block max-h-64 max-w-full" />
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full text-blue-500"
        aria-hidden="true"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
      >
        {shape.shape === 'rect' && (
          <rect
            x={finite(shape.x)}
            y={finite(shape.y)}
            width={finite(shape.width)}
            height={finite(shape.height)}
            fill="currentColor"
            fillOpacity="0.35"
          />
        )}
        {shape.shape === 'circle' && (
          <circle
            cx={finite(shape.x)}
            cy={finite(shape.y)}
            r={finite(shape.radius)}
            fill="currentColor"
            fillOpacity="0.35"
          />
        )}
        {shape.shape === 'polygon' && (
          <>
            <polygon
              points={shape.points.map(([x, y]) => `${finite(x)},${finite(y)}`).join(' ')}
              fill="currentColor"
              fillOpacity="0.35"
            />
            {shape.points.map(([x, y], i) => (
              <circle key={i} cx={finite(x)} cy={finite(y)} r="0.012" fill="currentColor" />
            ))}
          </>
        )}
      </svg>
    </button>
  );
}

const placeRectangle = <T extends Omit<KnowledgeZone, 'id'>>(rect: T, { x, y }: KnowledgePoint): T => ({
  ...rect,
  x: Math.min(x, Math.max(0, 1 - (rect.width || 0))),
  y: Math.min(y, Math.max(0, 1 - (rect.height || 0))),
});

export function HotspotFields({
  config,
  image,
  change,
}: {
  config: KnowledgeQuestionConfigMap['hotspot'];
  image: string;
  change: (value: KnowledgeQuestionConfigMap['hotspot']) => void;
}) {
  return (
    <>
      <p className="text-theme-text-muted text-sm">
        Coordinates are fractions of the image from 0 to 1. Click a preview to place the region or add a polygon point.
      </p>
      <NumberField
        label="Maximum clicks (blank: one per region)"
        value={config.max_clicks}
        change={(max_clicks) => change({ ...config, max_clicks })}
        min={1}
        max={40}
      />
      <ItemList
        title="Target regions"
        singular="region"
        items={config.regions}
        change={(regions) => change({ ...config, regions })}
        itemKey={(region) => region.id}
        create={(): KnowledgeRegion => ({ id: entryId('region'), shape: 'rect', ...rectangle })}
        max={20}
        render={(region, update, i) => (
          <>
            <p className="text-sm font-medium">Region {i + 1}</p>
            <SelectField
              label="Shape"
              value={region.shape}
              change={(shape) => {
                const base = { id: region.id, label: region.label ?? null };
                if (shape === 'rect') update({ ...base, shape, ...rectangle });
                else if (shape === 'circle') update({ ...base, shape, ...origin, radius: 0.25 });
                else if (shape === 'polygon') update({ ...base, shape, points: [] });
              }}
            >
              <option value="rect">Rectangle</option>
              <option value="circle">Circle</option>
              <option value="polygon">Polygon</option>
            </SelectField>
            <TextField
              label="Region label (optional)"
              maxLength={200}
              value={region.label || ''}
              change={(label) => update({ ...region, label: label || null })}
            />
            <Preview
              src={image}
              shape={region}
              onPoint={(point) => {
                if (region.shape === 'rect') update(placeRectangle(region, point));
                else if (region.shape === 'circle') update({ ...region, ...point });
                else if (region.points.length < 50)
                  update({ ...region, points: [...region.points, [point.x, point.y]] });
              }}
            />
            {region.shape === 'rect' && <RectangleFields rect={region} change={update} />}
            {region.shape === 'circle' && (
              <>
                <PointFields point={region} change={(point) => update({ ...region, ...point })} />
                <Coordinate label="Radius" value={region.radius} change={(radius) => update({ ...region, radius })} />
              </>
            )}
            {region.shape === 'polygon' && (
              <ItemList<[number, number]>
                title="Polygon points (at least three)"
                singular="point"
                items={region.points}
                change={(points) => update({ ...region, points })}
                create={() => [0.5, 0.5]}
                max={50}
                render={([x, y], setPoint, index) => (
                  <>
                    <p className="text-sm">Point {index + 1}</p>
                    <PointFields point={{ x, y }} change={(point) => setPoint([point.x, point.y])} />
                  </>
                )}
              />
            )}
          </>
        )}
      />
    </>
  );
}

export function ImageLabelFields({
  config,
  image,
  change,
}: {
  config: KnowledgeQuestionConfigMap['image_labeling'];
  image: string;
  change: (value: KnowledgeQuestionConfigMap['image_labeling']) => void;
}) {
  return (
    <>
      <TextItems
        title="Labels (extra labels are distractors)"
        singular="label"
        items={config.labels}
        max={40}
        change={(labels) => change({ ...config, labels })}
      />
      <p className="text-theme-text-muted text-sm">
        Coordinates are fractions from 0 to 1. Click the preview to position the drop zone.
      </p>
      <ItemList
        title="Drop zones"
        singular="drop zone"
        items={config.zones}
        itemKey={(zone) => zone.id}
        max={30}
        change={(zones) => change({ ...config, zones })}
        create={() => ({ id: entryId('zone'), ...rectangle, label_id: '' })}
        render={(zone, update, i) => (
          <>
            <p className="text-sm font-medium">Drop zone {i + 1}</p>
            <ItemSelect
              label="Correct label"
              items={config.labels}
              value={zone.label_id}
              change={(label_id) => update({ ...zone, label_id })}
            />
            <Preview
              src={image}
              shape={{ ...zone, shape: 'rect' }}
              onPoint={(point) => update(placeRectangle(zone, point))}
            />
            <RectangleFields rect={zone} change={update} />
          </>
        )}
      />
    </>
  );
}
