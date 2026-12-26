import type { TrajectoryTimeProperties } from '@/interfaces/data-interfaces';
import type { RoadWindow } from '@/interfaces/prism';
import { formatDensityTime } from '@/utils/stkde';
import { formatAlignedTime } from '@/utils/axes-utils';
import { PROCESSED_NEIGHBORS_FIELD, PROCESSED_TIME_FIELD } from '@/utils/constants';

const hiddenKeys = new Set([
  '_geojson', '_layer_config', '_dataset_type', '_original_index', '_sequence',
  '_time_progress', '_is_stay_point', '_stay_cluster', '_interpolated_start',
  'color_rgba', PROCESSED_NEIGHBORS_FIELD, PROCESSED_TIME_FIELD,
]);

export type MapHoverInfo = { x: number; y: number; label?: string } & (
  | { properties: Record<string, unknown> }
  | { roadWindow: RoadWindow; originMs: number; sliceTimeMs?: number }
);

function isoTime(value: unknown) {
  if (typeof value !== 'number') return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function featureAttributes(properties: Record<string, unknown>): Record<string, unknown> {
  if (typeof properties.density === 'number' && properties.density_measure) {
    return {
      Density: Number(properties.density.toPrecision(5)) + ' ' + properties.density_unit,
      Band: properties.density_band,
      Slice: typeof properties.time_slice_index === 'number'
        ? (properties.time_slice_index + 1) + ' / ' + properties.time_slice_count : 'All times',
      [typeof properties._elapsed_ms === 'number' ? 'Elapsed' : 'Sample time']:
        typeof properties._elapsed_ms === 'number' ? formatAlignedTime(properties._elapsed_ms)
          : typeof properties._timestamp === 'number' ? formatDensityTime(properties._timestamp) : undefined,
      'Interval (UTC)': properties._elapsed_ms == null ? properties.time_range : undefined,
      'Cell size': Number(properties.cell_size_m).toPrecision(4) + ' m',
    };
  }
  if (('time_slice_index' in properties || properties.ground_projection) && 'count' in properties) return buildCubeTooltipProps(properties);

  const times: TrajectoryTimeProperties = properties;
  const displayTime = typeof times._elapsed_ms === 'number' && Number.isFinite(times._elapsed_ms)
    ? formatAlignedTime(times._elapsed_ms) : undefined;
  if (typeof properties._stay_start_ms === 'number' && typeof properties._stay_end_ms === 'number') {
    return {
      User: properties._user_id, Location: properties._stay_label,
      'Original Start (UTC)': isoTime(properties._stay_start_ms),
      'Original End (UTC)': isoTime(properties._stay_end_ms),
      'Display Midpoint': displayTime, 'Duration (seconds)': properties._stay_duration,
      'GPS Points': properties._stay_point_count,
    };
  }

  const fields = { ...properties };
  const originalTime = isoTime(times._original_timestamp_ms);
  if (originalTime) {
    delete fields._timestamp;
    delete fields._original_timestamp_ms;
    delete fields._elapsed_ms;
    fields['Original Time (UTC)'] = originalTime;
    if (properties._interpolated_start) fields['Clipped Start'] = displayTime ?? isoTime(times._timestamp);
    else if (displayTime) fields['Display Time'] = displayTime;
  }
  if (fields._user_id != null) {
    if (fields.user_id == null) fields['User ID'] = fields._user_id;
    delete fields._user_id;
  }
  return fields;
}

export function getMapHoverInfo(
  { x, y, object }: { x: number; y: number; object?: unknown },
  originMs?: number, label?: string,
): MapHoverInfo | null {
  if (!object || typeof object !== 'object') return null;
  const obj = object as Record<string, unknown>;
  if (originMs != null && Array.isArray(obj.roadWindow) && obj.roadWindow.length === 5 && obj.roadWindow.every(Number.isFinite)) {
    return { x, y, roadWindow: obj.roadWindow as RoadWindow, originMs,
      sliceTimeMs: typeof obj.sliceTimeMs === 'number' ? obj.sliceTimeMs : undefined };
  }

  let fields: Record<string, unknown> = {};
  if (obj.properties && typeof obj.properties === 'object') {
    fields = featureAttributes(obj.properties as Record<string, unknown>);
  } else if (typeof obj.lng === 'number' && typeof obj.lat === 'number') {
    fields = { Name: obj.label, Longitude: obj.lng, Latitude: obj.lat, Z: obj.alt,
      'Time (UTC)': isoTime(obj.timestamp), 'User ID': obj.userId };
  } else if (typeof obj.sliceTimeMs === 'number') {
    fields = { 'Slice time (UTC)': isoTime(obj.sliceTimeMs) };
  }
  const entries = Object.entries(fields).filter(([key, value]) =>
    value != null && !hiddenKeys.has(key) && !key.startsWith('_layer_'));
  if (entries.length) return { x, y, label, properties: Object.fromEntries(entries) };

  const geometry = obj.geometry as GeoJSON.Geometry | undefined;
  if (!geometry) return null;
  const properties: Record<string, unknown> = { Geometry: geometry.type };
  if (geometry.type === 'Point') [properties.Longitude, properties.Latitude] = geometry.coordinates;
  return { x, y, label, properties };
}

function buildCubeTooltipProps(properties: Record<string, unknown>): Record<string, unknown> {
  // Space-Time Cube cells carry a handful of useful fields among internal
  // bookkeeping. Show the exposure value (mean env_value) when an environment
  // dataset was joined, plus the point count and the slice time.
  const out: Record<string, unknown> = {};

  if (typeof properties.person_minutes === 'number') {
    out['Estimated person-minutes'] = Number(properties.person_minutes.toPrecision(5));
    out['Unique individuals'] = properties.unique_individuals;
    if (properties.time_range) out['Interval (UTC)'] = properties.time_range;
  }

  const exposure = properties.env_value;
  if (properties.cube_measure === 'dynamic_exposure') {
    const unit = properties.env_unit;
    out['Mean · ' + properties.env_field] = typeof exposure === 'number' ? exposure.toFixed(2) + ' ' + unit : 'No match';
    if (typeof properties.exposure_integral === 'number') {
      out['Cumulative exposure'] = properties.exposure_integral.toFixed(3) + ' ' + unit + '·h';
    }
    if (typeof properties.exposure_coverage === 'number') {
      out['Exposure coverage'] = (100 * properties.exposure_coverage).toFixed(1) + '%';
    }
    if (typeof properties.matched_minutes === 'number') out['Matched minutes'] = properties.matched_minutes.toFixed(2);
    if (typeof properties.above_threshold_minutes === 'number') {
      out['Minutes above ' + properties.exposure_threshold + ' ' + unit] = properties.above_threshold_minutes.toFixed(2);
    }
  } else if (typeof exposure === 'number' && Number.isFinite(exposure)) {
    out['Exposure'] = exposure.toFixed(2);
  }

  const count = properties.count;
  if (typeof count === 'number' && Number.isFinite(count)) {
    out['Points'] = count;
  }

  const timeValue = properties.time_value;
  if (typeof timeValue === 'string' && !out['Interval (UTC)']) {
    const d = new Date(timeValue);
    if (!isNaN(d.getTime())) out['Time'] = d.toLocaleString();
  }

  return out;
}
