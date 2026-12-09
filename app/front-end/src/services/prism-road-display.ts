import type { PrismResult, RoadDetail, RoadWindow } from '@/interfaces/prism';

type Selection = { roads: PrismResult; total: number; shown: number };

// A worker owns one immutable result. Reuse the same visible intervals on the
// ground, in the continuous view and at every frame of playback.
const cache = new WeakMap<PrismResult, Map<RoadDetail, Selection>>();

export function displayRoads(result: PrismResult, detail: RoadDetail): Selection {
  let selections = cache.get(result);
  if (!selections) {
    selections = new Map();
    cache.set(result, selections);
  }
  const cached = selections.get(detail);
  if (cached) return cached;
  const selection = selectRoads(result, detail);
  selections.set(detail, selection);
  return selection;
}

function selectRoads(result: PrismResult, detail: RoadDetail): Selection {
  const { data, metrics } = result;
  const total = data.features.reduce((n, f) =>
    n + (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.length : 0), 0);
  const full = { roads: result, total, shown: total };
  // More time sheets multiply the drawing cost, even at the same road density.
  const target = Math.min(detail === 'main' ? 7_500 : 15_000, Math.floor(225_000 / metrics.time_slices));
  if (detail === 'all' || (detail === 'auto' && total <= target)) return full;

  // Slack is maximal everywhere along a fastest A–B path. Keep those roads,
  // access links and short approaches at either anchor regardless of class.
  const detour = (w: RoadWindow) =>
    metrics.max_activity_sec - Math.min(w[1] - w[0], w[3] - w[2]);
  const tier = (w: RoadWindow, rank: number) =>
    w[4] < 0 || detour(w) <= 1e-6 || Math.min(w[0], w[2]) <= 10 ||
      metrics.total_budget_sec - Math.max(w[1], w[3]) <= 10 ? 0 : rank;

  const counts = new Uint32Array(7);
  let bestClass = 6;
  const batches: { feature: GeoJSON.Feature<GeoJSON.MultiLineString>; ranks: Uint8Array }[] = [];
  for (const f of data.features) {
    if (f.geometry.type !== 'MultiLineString' || f.properties?._dataset_type !== 'network-pna') continue;
    const windows = f.properties.windows_sec as RoadWindow[];
    const ranks = new Uint8Array(windows.length);
    for (let i = 0; i < windows.length; i++) {
      const roadClass = f.properties.road_tiers?.[i] ?? 4;
      if (roadClass > 0) bestClass = Math.min(bestClass, roadClass);
      const rank = tier(windows[i], roadClass);
      counts[rank]++;
      ranks[i] = rank;
    }
    batches.push({ feature: { ...f, geometry: f.geometry }, ranks });
  }

  // Remove entire classes, never every nth segment of a through road.
  // Fall back to the highest available class on all-local or untagged input.
  let limit = detail === 'main' ? Math.max(3, bestClass) : 6;
  let kept = counts.slice(0, limit + 1).reduce((n, c) => n + c, 0);
  while (kept > target && limit > 0 && kept - counts[limit] > counts[0]) {
    kept -= counts[limit--];
  }
  if (kept === total && kept <= target) return full;

  // A single class (often an untagged GeoJSON) may itself exceed the budget.
  // Keep a contiguous travel-time corridor around the fastest route instead
  // of introducing periodic holes. Whole seconds keep equal-cost ties together.
  let maxDetour = Infinity;
  if (kept > target) {
    const histogram = new Uint32Array(Math.ceil(metrics.total_budget_sec) + 1);
    for (const { feature, ranks } of batches) {
      const windows = feature.properties!.windows_sec as RoadWindow[];
      for (let i = 0; i < ranks.length; i++) {
        if (ranks[i] && ranks[i] <= limit) histogram[Math.ceil(detour(windows[i]))]++;
      }
    }
    let n = counts[0];
    maxDetour = 0;
    while (maxDetour + 1 < histogram.length && n < target) n += histogram[++maxDetour];
  }

  const features = data.features.filter(f => f.geometry.type !== 'MultiLineString');
  let shown = 0;
  for (const { feature, ranks } of batches) {
    const windows = feature.properties!.windows_sec as RoadWindow[];
    const coordinates: GeoJSON.Position[][] = [];
    const times: RoadWindow[] = [];
    for (let i = 0; i < ranks.length; i++) {
      if (ranks[i] > limit || (ranks[i] && detour(windows[i]) > maxDetour)) continue;
      coordinates.push(feature.geometry.coordinates[i]);
      times.push(windows[i]);
    }
    if (!times.length) continue;
    shown += times.length;
    features.push({
      type: 'Feature', geometry: { type: 'MultiLineString', coordinates },
      properties: { _dataset_type: 'network-pna', windows_sec: times },
    });
  }
  if (!shown || shown === total) return full;
  return { roads: { ...result, data: { ...data, features } }, total, shown };
}

type XY = [number, number];
const degrees = new WeakMap<PrismResult, Map<string, number>>();
const key = (p: number[]) => p[0] + ',' + p[1];

// Dense, stacked overview only. Merge disjoint pairs so errors never accumulate.
// A join must be an actual shared degree-two vertex, never a gap or junction.
export function compactSheet(result: PrismResult, lines: [XY, XY][], cos: number, span: number) {
  let degree = degrees.get(result);
  if (!degree) {
    degree = new Map();
    for (const { geometry } of result.data.features) {
      if (geometry.type !== 'MultiLineString') continue;
      for (const line of geometry.coordinates) for (const p of line) {
        const id = key(p);
        degree.set(id, (degree.get(id) ?? 0) + 1);
      }
    }
    degrees.set(result, degree);
  }
  const tolerance = Math.min(.5, span / 10_000) / 111320;
  const out: [XY, XY][] = [];
  for (let i = 0; i < lines.length; i++) {
    const [a, b] = lines[i];
    const next = lines[i + 1];
    if (next && b[0] === next[0][0] && b[1] === next[0][1] && degree.get(key(b)) === 2) {
      const c = next[1];
      const dx = (b[0] - a[0]) * cos, dy = b[1] - a[1];
      const ex = (c[0] - b[0]) * cos, ey = c[1] - b[1];
      if (dx * ex + dy * ey > 0 && Math.abs(dx * ey - dy * ex) <= tolerance * Math.hypot(dx + ex, dy + ey)) {
        out.push([a, c]);
        i++;
        continue;
      }
    }
    out.push(lines[i]);
  }
  return out;
}
