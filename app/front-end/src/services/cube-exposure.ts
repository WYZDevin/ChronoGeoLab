import type { FeatureCollection, GeoJSONFeature } from '@/interfaces/data-interfaces';

const HOUR = 3_600_000;
const helperField = /^(id|fid|objectid|hour|lat|lng|lon|latitude|longitude|x|y|z|time|timestamp|elevation|altitude)$/i;

function numeric(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !value.trim()) return NaN;
  return Number(value);
}

// The backend interprets unzoned clocks as UTC. Avoid the browser's local
// time zone, including its daylight-saving rules, for both input datasets.
function utcHour(value: unknown): number {
  const epoch = numeric(value);
  if (Number.isFinite(epoch)) {
    const ms = Math.abs(epoch) < 1e12 ? epoch * 1000 : epoch;
    return Math.floor(new Date(ms).getTime() / HOUR);
  }
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  const parts = /^(?:(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  if (!parts) return NaN;
  const year = Number(parts[1] ?? parts[6]);
  const month = Number(parts[2] ?? parts[4]);
  const day = Number(parts[3] ?? parts[5]);
  const hour = Number(parts[7] ?? 0);
  const minute = Number(parts[8] ?? 0);
  if (hour > 23 || minute > 59 || Number(parts[9] ?? 0) > 59) return NaN;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return NaN;
  const zone = parts[10]?.replace(':', '');
  let offset = 0;
  if (zone && zone.length > 1) {
    const h = Number(zone.slice(1, 3));
    const m = Number(zone.slice(3));
    if (h > 23 || m > 59) return NaN;
    offset = (h * 60 + m) * (zone[0] === '-' ? -1 : 1);
  }
  return Math.floor((date.getTime() - offset * 60_000) / HOUR);
}

function point(feature: GeoJSONFeature): [number, number] | undefined {
  const coords = feature.geometry?.coordinates;
  if (feature.geometry?.type === 'Point' && Number.isFinite(coords?.[0]) && Number.isFinite(coords?.[1])) {
    return coords;
  }
}

interface Reading {
  xy: [number, number];
  value: number;
  order: number;
}

// A balanced 2D k-d tree per requested hour. Small leaves keep the cost of
// building the index low for sparse grids. Preserve input order for ties.
type Tree = Reading[] | { axis: 0 | 1; split: number; left: Tree; right: Tree };

function index(readings: Reading[], axis: 0 | 1 = 0): Tree {
  if (readings.length <= 24) return readings;
  readings.sort((a, b) => a.xy[axis] - b.xy[axis]);
  const mid = readings.length >> 1;
  const next = axis === 0 ? 1 : 0;
  return {
    axis, split: readings[mid].xy[axis],
    left: index(readings.slice(0, mid), next),
    right: index(readings.slice(mid), next),
  };
}

function nearest(tree: Tree, xy: [number, number]): number {
  let distance = Infinity;
  let best: Reading | undefined;
  function search(node: Tree) {
    if (Array.isArray(node)) {
      for (const row of node) {
        const d = (xy[0] - row.xy[0]) ** 2 + (xy[1] - row.xy[1]) ** 2;
        if (d < distance || (d === distance && best && row.order < best.order)) {
          distance = d;
          best = row;
        }
      }
      return;
    }
    const delta = xy[node.axis] - node.split;
    search(delta < 0 ? node.left : node.right);
    if (delta * delta <= distance) search(delta < 0 ? node.right : node.left);
  }
  search(tree);
  return best?.value ?? NaN;
}

export interface ExposureInput {
  trajectory: FeatureCollection;
  timeField: string;
  indicator?: string;
  environment?: FeatureCollection;
  datasetId?: string;
}

export function matchExposure({ trajectory, timeField, indicator, environment }: ExposureInput): Float64Array {
  if (!environment?.features.length) {
    throw new Error('The environment dataset is empty or unavailable. Reload it or clear Environment Dataset to show counts.');
  }
  const hours = trajectory.features.map(f => utcHour(f.properties?.[timeField]));
  const dated = new Map<number, Reading[]>();
  const daily = new Map<number, Reading[]>();
  for (const h of hours) {
    if (!Number.isFinite(h)) continue;
    dated.set(h, []);
    daily.set(((h % 24) + 24) % 24, []);
  }
  if (!dated.size) throw new Error('No valid trajectory times. Check the Datetime Column.');

  let field = indicator?.trim();
  let hasValues = false;
  let hasTimes = false;
  for (const [order, feature] of environment.features.entries()) {
    const props = feature.properties;
    const xy = point(feature);
    if (!xy || !props) continue;
    field ||= Object.keys(props).find(k => !helperField.test(k) && Number.isFinite(numeric(props[k])));
    if (!field) continue;
    const value = numeric(props[field]);
    if (!Number.isFinite(value)) continue;
    hasValues = true;
    // Never turn a dated observation into an every-day reading, even when
    // the grid also includes a redundant hour-of-day column.
    const hasDate = props.timestamp != null && props.timestamp !== '';
    const hour = hasDate ? utcHour(props.timestamp) : numeric(props.hour);
    if (!Number.isInteger(hour) || (!hasDate && (hour < 0 || hour > 23))) continue;
    hasTimes = true;
    (hasDate ? dated : daily).get(hour)?.push({ xy, value, order });
  }
  if (!hasValues) {
    throw new Error('No numeric environmental readings found. Select a numeric indicator on a point dataset.');
  }
  if (!hasTimes) {
    throw new Error('Environmental readings need a valid timestamp or an hour from 0 to 23.');
  }

  const trees = new Map<Reading[], Tree>();
  const values = new Float64Array(hours.length).fill(NaN);
  let matched = 0;
  for (const [i, hour] of hours.entries()) {
    const exact = dated.get(hour);
    const rows = exact?.length ? exact : daily.get(((hour % 24) + 24) % 24);
    const xy = point(trajectory.features[i]);
    if (!rows?.length || !xy) continue;
    let tree = trees.get(rows);
    if (!tree) {
      tree = index(rows);
      trees.set(rows, tree);
    }
    values[i] = nearest(tree, xy);
    matched++;
  }
  if (!matched) {
    throw new Error('No environmental readings matched the trajectory. Check the dates and UTC hours, or clear Environment Dataset to show counts.');
  }
  return values;
}
