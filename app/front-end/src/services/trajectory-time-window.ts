import type { MapDataset, TrajectorySegment, TrajectoryTimeWindow } from '@/interfaces/map-types';
import { PROCESSED_HEIGHT_FIELD } from '@/utils/constants';

export const DAY_MS = 86_400_000;

export interface TrajectoryTimeRange {
  startMs: number;
  endMs: number;
  aligned: boolean;
  heightPerMs: number;
}

type TimeBounds = Pick<TrajectoryTimeWindow, 'startMs' | 'endMs'>;
const ranges = new WeakMap<MapDataset, TrajectoryTimeRange | null>();

export function getTrajectoryTimeRange(dataset: MapDataset): TrajectoryTimeRange | null {
  const cached = ranges.get(dataset);
  if (cached !== undefined) return cached;

  let startMs = Infinity;
  let endMs = -Infinity;
  let aligned = false;
  let firstFixMs = Infinity;
  let firstHeight = 0;
  let lastHeight = 0;
  for (const feature of dataset.data.features) {
    const time = feature.properties?._timestamp;
    if (typeof time !== 'number' || !Number.isFinite(time)) continue;
    const elapsed = feature.properties?._elapsed_ms;
    const hasElapsed = typeof elapsed === 'number' && Number.isFinite(elapsed);
    aligned ||= hasElapsed;
    startMs = Math.min(startMs, hasElapsed ? time - elapsed : time);
    const height = Number(feature.properties?.[PROCESSED_HEIGHT_FIELD] ?? 0);
    if (time < firstFixMs) {
      firstFixMs = time;
      firstHeight = height;
    }
    if (time > endMs) {
      endMs = time;
      lastHeight = height;
    }
  }
  const heightPerMs = aligned
    ? lastHeight / (endMs - startMs || 1)
    : (lastHeight - firstHeight) / (endMs - firstFixMs || 1);
  const range = Number.isFinite(startMs) ? { startMs, endMs, aligned, heightPerMs } : null;
  ranges.set(dataset, range);
  return range;
}

export function interpolate(
  source: TrajectorySegment['source'],
  target: TrajectorySegment['target'],
  fraction: number,
): TrajectorySegment['source'] {
  if (fraction === 0) return source;
  if (fraction === 1) return target;
  return [
    source[0] + (target[0] - source[0]) * fraction,
    source[1] + (target[1] - source[1]) * fraction,
    source[2] + (target[2] - source[2]) * fraction,
  ];
}

export function clipTrajectorySegment(segment: TrajectorySegment, bounds: TimeBounds): TrajectorySegment | null {
  const start = segment.properties._timestamp;
  const end = segment.endMs;
  if (typeof start !== 'number' || !Number.isFinite(start) || end == null || !Number.isFinite(end)) return null;
  if (end < bounds.startMs || start > bounds.endMs) return null;
  if (start >= bounds.startMs && end <= bounds.endMs) return segment;

  const first = Math.max(start, bounds.startMs);
  const last = Math.min(end, bounds.endMs);
  if (first >= last) return null;

  const source = interpolate(segment.source, segment.target, (first - start) / (end - start));
  const target = interpolate(segment.source, segment.target, (last - start) / (end - start));
  let properties = segment.properties;
  if (first !== start) {
    properties = {
      ...properties,
      _timestamp: first,
      longitude: source[0],
      latitude: source[1],
      [PROCESSED_HEIGHT_FIELD]: source[2],
    };
    const elapsed = properties._elapsed_ms;
    if (typeof elapsed === 'number') properties._elapsed_ms = elapsed + first - start;
    properties._interpolated_start = true;
  }
  return { source, target, properties, endMs: last };
}

export function clipStay(
  feature: GeoJSON.Feature,
  bounds: TimeBounds,
  range: TrajectoryTimeRange,
): GeoJSON.Feature | null {
  const midpoint = feature.properties?._timestamp;
  if (typeof midpoint !== 'number' || !Number.isFinite(midpoint)) return null;
  const duration = feature.properties?._stay_duration;
  const half = typeof duration === 'number' && Number.isFinite(duration) ? duration * 500 : 0;
  if (midpoint + half < bounds.startMs || midpoint - half > bounds.endMs) return null;

  // A stay that overlaps the window is shown at its midpoint or the nearest
  // boundary. Its tooltip still reports the original stay interval.
  const time = Math.max(bounds.startMs, Math.min(midpoint, bounds.endMs));
  if (time === midpoint || feature.geometry?.type !== 'Point') return feature;

  const height = feature.properties?.[PROCESSED_HEIGHT_FIELD] ?? feature.geometry.coordinates[2] ?? 0;
  return {
    ...feature,
    properties: {
      ...feature.properties,
      [PROCESSED_HEIGHT_FIELD]: height + (time - midpoint) * range.heightPerMs,
    },
  };
}
