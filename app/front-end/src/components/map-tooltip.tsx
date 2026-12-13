import type { MapHoverInfo } from '@/utils/map-hover';
import { PrismRoadTooltip } from './prism-road-tooltip';

export function MapTooltip({ info, width, height }: { info: MapHoverInfo; width: number; height: number }) {
  const road = 'roadWindow' in info;
  const placeLeft = info.x > width / 2;
  const roadWidth = Math.min(320, width - 16);
  const roadLeft = placeLeft ? info.x - roadWidth - 12 : info.x + 12;
  const horizontal = road
    ? { width: roadWidth, left: Math.max(8, Math.min(width - roadWidth - 8, roadLeft)) }
    : { maxWidth: Math.min(320, width / 2 - 16), ...(placeLeft ? { right: width - info.x + 12 } : { left: info.x + 12 }) };

  return (
    <div
      role="tooltip"
      data-testid="map-tooltip"
      className={`pointer-events-none absolute z-20 px-3 py-2 text-xs ${road ? 'map-surface' : 'rounded-lg bg-gray-900/90 text-white shadow-lg'}`}
      style={{
        ...horizontal,
        ...(info.y > height / 2 ? { bottom: height - info.y + 12 } : { top: info.y + 12 }),
        ...(!road && { maxHeight: height / 2 - 16, overflow: 'hidden' }),
      }}
    >
      {road ? <PrismRoadTooltip roadWindow={info.roadWindow} originMs={info.originMs} sliceTimeMs={info.sliceTimeMs} /> : (
        <table className="border-collapse text-left">
          {info.label && <caption className="pb-1 text-left font-semibold text-white">{info.label}</caption>}
          <tbody>
            {Object.entries(info.properties).map(([key, value]) => (
              <tr key={key}>
                <td className="pr-3 py-0.5 text-gray-200 font-medium break-words align-top">
                  {formatKey(key)}
                </td>
                <td className="py-0.5 text-gray-100 break-all max-w-[180px]">
                  {formatValue(value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function formatKey(key: string): string {
  // Convert _snake_case to Title Case
  return key
    .replace(/^_+/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function formatValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return value.toLocaleString();
    return value.toFixed(4);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === 'object') return JSON.stringify(value);
  const str = String(value);
  return str.length > 60 ? str.slice(0, 57) + '...' : str;
}
