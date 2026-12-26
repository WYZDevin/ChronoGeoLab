import type { FeatureCollection } from '@/interfaces/data-interfaces';
import { idText, scopeTrajectory } from './analysis-scope';

function milliseconds(input: unknown) {
  if (typeof input === 'number') return Math.abs(input) < 1e12 ? input * 1000 : input;
  const value = String(input).trim();
  // Match the server's UTC interpretation of offset-free timestamps.
  return Date.parse(/[zZ]$|[T ].*[+-]\d{2}:?\d{2}$/.test(value) ? value : value + 'Z');
}

function quantile(sorted: number[], fraction: number) {
  const pos = fraction * (sorted.length - 1);
  const lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo);
}

function mean(values: number[]) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function extent(values: number[]) {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return hi - lo;
}

// Local tangent-plane estimate only. The final grid uses the server's
// azimuthal equidistant projection and is reported with the result.
function estimateGrid(lng: number[], lat: number[], slices: number, options: Record<string, unknown>) {
  const cx = mean(lng), cy = mean(lat);
  const x = lng.map(v => (v - cx) * 111320 * Math.cos(cy * Math.PI / 180));
  const y = lat.map(v => (v - cy) * 111320);
  const radii = x.map((v, i) => Math.hypot(v, y[i])).sort((a, b) => a - b);
  const rms = Math.sqrt(mean(radii.map(v => v * v)));
  const scale = Math.min(rms, quantile(radii, 0.5) / 0.6745 || rms);
  const spatial = Number(options.spatialBandwidthMeters) || 0.9 * scale * lng.length ** (-1 / 6) || 50;
  const width = extent(x) + 2 * spatial, height = extent(y) + 2 * spatial;
  const requested = Number(options.cellSizeMeters);
  let cell = requested || Math.min(width, height) / 50;
  const cap = Math.min(requested ? 62500 : 2500, Math.floor(1e6 / slices));
  const fits = (m: number) => Math.ceil(width / m) * Math.ceil(height / m) <= cap;
  if (!fits(cell)) {
    let low = cell, high = Math.max(width, height);
    for (let i = 0; i < 40; i++) {
      const mid = (high + low) / 2;
      if (fits(mid)) high = mid;
      else low = mid;
    }
    cell = high;
  }
  return { spatial, cell, coarsened: requested > 0 && cell > requested * 1.001 };
}

export function estimateStkde(data: FeatureCollection, time: string, options: Record<string, unknown>) {
  const features = scopeTrajectory(data, options).features.filter(f => f.geometry.type === 'Point');
  if (!features.length) throw new Error('No points selected.');
  const user = String(options.userIdField ?? '');
  const starts = new Map<string, number>();
  const lng: number[] = [], lat: number[] = [];
  const times = features.map(f => {
    const [x, y] = (f.geometry as GeoJSON.Point).coordinates;
    lng.push(x); lat.push(y);
    const t = milliseconds(f.properties?.[time]);
    if (!Number.isFinite(t)) throw new Error('Check the datetime column to preview coverage.');
    const id = idText(f, user);
    if (user && options.alignUserTime) starts.set(id, Math.min(starts.get(id) ?? Infinity, t));
    return t;
  });
  let origin = Infinity;
  for (const t of times) origin = Math.min(origin, t);
  const aligned = starts.size > 1;
  const seconds = times.map((t, i) => (t - (aligned ? starts.get(idText(features[i], user))! : origin)) / 1000)
    .sort((a, b) => a - b);
  const span = seconds[seconds.length - 1];
  const avg = mean(seconds);
  const sigma = Math.sqrt(mean(seconds.map(v => (v - avg) ** 2)));
  const robust = (quantile(seconds, 0.75) - quantile(seconds, 0.25)) / 1.34;
  const temporal = Number(options.temporalBandwidthMinutes) * 60 ||
    0.9 * Math.min(sigma, robust || sigma) * seconds.length ** -0.2 || 60;
  const recommended = span ? Math.min(240, Math.max(10, Math.floor(span / (2 * temporal)) + 2)) : 1;
  const n = Math.min(240, Number(options.nTimeSlices) || recommended);
  let samples: number[];
  if (!span) {
    samples = [0];
  } else if (options.timeSliceMethod === 'fixed_duration') {
    let step = Number(options.sliceDurationHours) * 3600;
    if (!(step > 0)) throw new Error('Enter a positive slice duration.');
    const offset = !aligned && options.sliceAnchor ? (milliseconds(options.sliceAnchor) - origin) / 1000 : 0;
    const start = Number.isFinite(offset) ? offset + Math.floor(-offset / step) * step : 0;
    const count = Math.ceil((span - start) / step);
    if (count > 240) step = (span - start) / 240;
    samples = Array.from({ length: Math.min(240, count) }, (_, i) => start + step * (i + 0.5));
  } else if (options.timeSliceMethod === 'equal_count') {
    const edges = [...new Set(Array.from({ length: n + 1 }, (_, i) => quantile(seconds, i / n)))];
    samples = edges.slice(1).map((end, i) => (edges[i] + end) / 2);
  } else {
    samples = n === 1 ? [avg] : Array.from({ length: n }, (_, i) => span * i / (n - 1));
  }

  let covered = 0, nearest = 0;
  for (const t of seconds) {
    while (nearest + 1 < samples.length && t > (samples[nearest] + samples[nearest + 1]) / 2) nearest++;
    if (Math.abs(t - samples[nearest]) < temporal) covered++;
  }
  return { covered, total: times.length, temporal, slices: samples.length, recommended,
    ...estimateGrid(lng, lat, samples.length, options) };
}

export type StkdeEstimate = ReturnType<typeof estimateStkde>;
