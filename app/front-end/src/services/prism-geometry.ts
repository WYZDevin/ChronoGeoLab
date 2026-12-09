import type {
  Color, Marks, Position, PrismDrawing, PrismResult, PrismView, RoadWindow, VertexWindow,
} from '@/interfaces/prism';
import { hasRoadDetail, isNetworkModel } from '@/interfaces/prism';
import { convexHull, loftPrism, resampleConvexRing, SURFACE_RING_RES } from './prism-hull';
import { compactSheet, displayRoads } from './prism-road-display';

const EPS = 1e-6;
const at = (p: number[], z: number): Position => [p[0], p[1], z];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const marks = (): Marks => ({ faces: [], paths: [], points: [] });
const teal: Color = [0, 132, 123, 220];
const blue: Color = [39, 94, 195, 215];
const low: Color = [6, 155, 136, 76];
const high: Color = [63, 92, 207, 76];

const clock = new Intl.DateTimeFormat(undefined, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function formatPrismTime(ms: number) {
  return clock.format(Math.round(ms));
}

/** Both bounds are affine on each returned fragment. Intersect the two
 * half-intervals at the SAME position, keeping zero-width point solutions. */
export function cutWindow(w: RoadWindow, elapsed: number): [number, number] | null {
  let start = 0, end = 1;
  for (const [a, b] of [[w[0] - elapsed, w[2] - elapsed], [elapsed - w[1], elapsed - w[3]]]) {
    if (a > EPS && b > EPS) return null;
    if (a > EPS) start = Math.max(start, a / (a - b));
    if (b > EPS) end = Math.min(end, a / (a - b));
  }
  if (start > end + EPS) return null;
  return [Math.min(1, start), Math.max(0, end)];
}

type XY = [number, number];

function interpolate(p: number[], q: number[], f: number): XY {
  return [mix(p[0], q[0], f), mix(p[1], q[1], f)];
}

function clippedRoad(
  line: GeoJSON.Position[], w: RoadWindow, elapsed: number, visit: (a: XY, b?: XY) => void,
) {
  const cut = cutWindow(w, elapsed);
  if (!cut) return;
  const [p, q] = line;
  visit(interpolate(p, q, cut[0]), cut[1] - cut[0] < 1e-10 ? undefined : interpolate(p, q, cut[1]));
}

/** All slices share the same clipping, including intermediate samples for the hull. */
function visitRoadCut(
  result: PrismResult, elapsed: number, stride: number, visit: (a: XY, b?: XY) => void,
) {
  let sequence = 0;
  for (const { geometry, properties } of result.data.features) {
    if (properties?._dataset_type !== 'network-pna') continue;
    if (geometry.type === 'Point') visit([geometry.coordinates[0], geometry.coordinates[1]]);
    if (geometry.type !== 'MultiLineString') continue;
    const windows = properties.windows_sec as RoadWindow[];
    for (let i = 0; i < windows.length; i++) {
      if (sequence++ % stride !== 0) continue;
      const w = windows[i];
      if (elapsed + EPS < Math.min(w[0], w[2]) || elapsed - EPS > Math.max(w[1], w[3])) continue;
      clippedRoad(geometry.coordinates[i], w, elapsed, visit);
    }
  }
}

/** The single-slice renderer and GeoJSON export use this same clipping routine. */
export function roadSlice(result: PrismResult, index: number, stride = 1) {
  const { metrics, anchors } = result;
  const last = metrics.time_slices - 1;
  const elapsed = metrics.total_budget_sec * index / last;
  const lines: [XY, XY][] = [], points: XY[] = [];
  if (index === 0 || index === last) {
    const anchor = anchors[index === 0 ? 0 : 1];
    points.push([anchor.lng, anchor.lat]);
    return { lines, points, elapsed };
  }
  visitRoadCut(result, elapsed, stride, (a, b) => {
    if (b) lines.push([a, b]);
    else points.push(a);
  });
  if (points.length) {
    // At a junction several edges can collapse to the same endpoint. Keep only
    // isolated points, since line endpoints are already part of the section.
    const key = (p: number[]) => p[0].toFixed(10) + ',' + p[1].toFixed(10);
    const isolated = new Map(points.map(p => [key(p), p]));
    for (const [p, q] of lines) {
      isolated.delete(key(p));
      isolated.delete(key(q));
      if (!isolated.size) break;
    }
    return { lines, points: [...isolated.values()], elapsed };
  }
  return { lines, points, elapsed };
}

function paint(layer: Marks, coords: Position[], color: Color, fill?: Color) {
  if (coords.length === 1) layer.points.push({ coords, color });
  else {
    layer.paths.push({ coords, color });
    if (fill && coords.length > 2) layer.faces.push({ coords, color: fill });
  }
}

function curtain(layer: Marks, a: Position, b: Position, c: Position, d: Position, color: Color) {
  // A zero-slack trip is a line. Triangles avoid a degenerate quad at the boundary.
  if (d[2] - a[2] > EPS) layer.faces.push({ coords: [a, c, d], color });
  if (c[2] - b[2] > EPS) layer.faces.push({ coords: [a, b, c], color });
}

// Keep the time axis to the left of the prism, with travel roughly left to right.
export function prismFrame(result: PrismResult) {
  const [w, s, e, n] = result.bounds;
  const [a, b] = result.anchors;
  const cos = Math.max(.05, Math.cos((s + n) * Math.PI / 360));
  const span = 111320 * Math.max(.0005, n - s, (e - w) * cos);
  const rotation = 15 * Math.PI / 180 - Math.atan2(b.lat - a.lat, (b.lng - a.lng) * cos);
  const left = .61 * span / 111320;
  const axis = [(w + e) / 2 - left * Math.cos(rotation) / cos, (s + n) / 2 + left * Math.sin(rotation)];
  return { span, cos, axis, bearing: rotation * 180 / Math.PI };
}

export function displayAnchors(result: PrismResult, view: PrismView): PrismResult['anchors'] {
  if (!view.focus) return result.anchors;
  const { span } = prismFrame(result);
  return [{ ...result.anchors[0], alt: 0 }, { ...result.anchors[1], alt: span * .85 * view.scale }];
}

type HullSection = {
  elapsed: number;
  slice: number;
  outline: XY[];
  ring: XY[];
};

// The worker holds one immutable build. Moving the time slider and stretching
// the vertical axis reuse its 2D hulls. Display sampling never affects the hull.
const hullCache = new WeakMap<PrismResult, HullSection[]>();

// Compute the full-network boundary without re-sorting every road at every
// instant. Segments that are wholly present for the same run of samples can
// share a hull: hull(A ∪ B) = hull(hull(A) ∪ hull(B)). Partial cuts still use
// the exact interpolated endpoints, including isolated points.
function hullSamples(result: PrismResult, steps: number): XY[][] {
  const budget = result.metrics.total_budget_sec;
  const first = (t: number) => Math.max(1, Math.ceil((t - EPS) * steps / budget));
  const last = (t: number) => Math.min(steps - 1, Math.floor((t + EPS) * steps / budget));
  const samples: XY[][] = Array.from({ length: steps }, () => []);
  const groups = new Map<number, { from: number; to: number; points: XY[] }>();
  for (const { geometry, properties } of result.data.features) {
    if (properties?._dataset_type !== 'network-pna') continue;
    if (geometry.type === 'Point') {
      for (const s of samples) s.push([geometry.coordinates[0], geometry.coordinates[1]]);
      continue;
    }
    if (geometry.type !== 'MultiLineString') continue;
    const windows = properties.windows_sec as RoadWindow[];
    for (let j = 0; j < windows.length; j++) {
      const w = windows[j];
      const from = first(Math.max(w[0], w[2]));
      const to = last(Math.min(w[1], w[3]));
      const line = geometry.coordinates[j];
      if (from <= to) {
        const key = from * steps + to;
        let group = groups.get(key);
        if (!group) {
          group = { from, to, points: [] };
          groups.set(key, group);
        }
        group.points.push(line[0] as XY, line[1] as XY);
      }
      const end = last(Math.max(w[1], w[3]));
      for (let i = first(Math.min(w[0], w[2])); i <= end; i++) {
        if (i === from && from <= to) { i = to; continue; }
        clippedRoad(line, w, budget * i / steps, (a, b) => {
          samples[i].push(a);
          if (b) samples[i].push(b);
        });
      }
    }
  }
  for (const { from, to, points } of groups.values()) {
    const boundary = convexHull(points);
    for (let i = from; i <= to; i++) for (const p of boundary) samples[i].push(p);
  }
  return samples;
}

function networkSections(result: PrismResult): HullSection[] {
  const cached = hullCache.get(result);
  if (cached) return cached;
  const { cos } = prismFrame(result);
  const intervals = result.metrics.time_slices - 1;
  // As in Original, loft at least three times as finely as the visible sheets.
  // Even a two-slice display needs interior samples for the continuous shell.
  const subdivisions = Math.max(3, Math.ceil(12 / intervals));
  const steps = intervals * subdivisions;
  const sections: HullSection[] = [];
  const samples = hullSamples(result, steps);
  for (let i = 1; i < steps; i++) {
    const elapsed = result.metrics.total_budget_sec * i / steps;
    const outline = convexHull(samples[i]);
    if (outline.length < 3) continue;
    const ring = resampleConvexRing(outline, SURFACE_RING_RES, cos);
    if (ring) sections.push({ elapsed, slice: i / subdivisions, outline, ring });
  }
  hullCache.set(result, sections);
  return sections;
}

function drawEnvelope(
  out: PrismDrawing, sections: HullSection[], start: Position, end: Position,
  z: (elapsed: number) => number, view: PrismView, onlySlice: boolean,
) {
  const single = view.mode === 'single';
  for (const { elapsed, slice, outline } of sections) {
    if (!Number.isInteger(slice)) continue;
    const ring = outline.map(p => at(p, z(elapsed)));
    if (single && slice === view.slice) out.activeHull = ring;
    if (!onlySlice) paint(out.envelope, [...ring, ring[0]], [70, 130, 220, single ? 78 : 110]);
  }
  if (onlySlice || view.mode === 'slices') return;
  const rings = sections.map(section => ({ z: z(section.elapsed), pts: section.ring }));
  const color: Color = [70, 130, 220, single ? 18 : 40];
  for (const { polygon } of loftPrism(rings, start, end)) {
    out.envelope.faces.push({ coords: polygon, color });
  }
}

export function drawPrism(result: PrismResult, view: PrismView, onlySlice = false): PrismDrawing {
  const anchors = displayAnchors(result, view);
  const [a, b] = anchors;
  const { total_budget_sec: T, time_slices: count } = result.metrics;
  const z = (t: number) => mix(a.alt, b.alt, t / T);
  const start: Position = [a.lng, a.lat, a.alt], end: Position = [b.lng, b.lat, b.alt];
  const out: PrismDrawing = {
    body: marks(), envelope: marks(), ground: marks(), forward: marks(), backward: marks(), axes: marks(),
    anchors: marks(), anchorsPair: anchors, labels: [], limited: false,
  };
  const { ground, body } = out;
  paint(out.anchors, [start], [185, 28, 28, 255]);
  paint(out.anchors, [end], [29, 78, 216, 255]);
  const { axis: [w, s], span, cos } = prismFrame(result);
  paint(out.axes, [[w, s, a.alt], [w, s, b.alt]], [79, 91, 111, 185]);
  const divisions = (b.alt - a.alt) < .3 * span ? 2 : 4;
  for (let i = 0; i <= divisions; i++) {
    const elapsed = T * i / divisions;
    const position: Position = [w, s, z(elapsed)];
    paint(out.axes, [position], [79, 91, 111, 230]);
    out.labels.push({ position, text: formatPrismTime(a.timestamp + elapsed * 1000) });
  }
  const continuous = view.mode === 'continuous';
  const single = view.mode === 'single';
  const network = isNetworkModel(result.metrics.prism_model);
  const hull = result.metrics.prism_model === 'network-hull';
  const sections = hull ? networkSections(result) : [];
  const envelope = sections.length > 0;
  if (envelope) drawEnvelope(out, sections, start, end, z, view, onlySlice);
  // A straight road or a zero-slack trip may have no cross-section with area.
  // Preserve the exact windows for that case instead of widening a line.
  out.flatNetwork = hull && !envelope;
  const selection = hasRoadDetail(result.metrics) ? displayRoads(result, view.roadDetail) : undefined;
  const displayed = selection?.roads ?? result;
  if (selection && selection.shown < selection.total) {
    out.roadSummary = { shown: selection.shown, total: selection.total };
  }
  const features = displayed.data.features;
  const nRoads = features.reduce((n, f) => n + (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.length : 0), 0);
  const stride = selection ? 1 : Math.max(1, Math.ceil(nRoads / 35000));
  out.limited = stride > 1;
  let sequence = 0;
  // When scrubbing a road prism we already have the static geometry on screen.
  const skipGround = onlySlice && single && network;
  const curtainColor: Color = [12, 146, 154, nRoads > 300 ? 13 : 48];
  for (const { geometry: g, properties: props } of features) {
    const kind = props?._dataset_type;
    if (!props || kind === 'prism-anchors') continue;
    if (skipGround) continue;
    if (kind === 'network-pna' && g.type === 'MultiLineString') {
      const windows = props.windows_sec as RoadWindow[];
      for (let i = 0; i < windows.length; i++) {
        if (sequence++ % stride !== 0) continue;
        const [p, q] = g.coordinates[i];
        const [ea, la, eb, lb, id] = windows[i];
        const properties = {
          'Road segment': id < 0 ? 'Anchor access' : id,
          'Earliest arrival at ends': [ea, eb].map(v => formatPrismTime(a.timestamp + v * 1000)).join(' → '),
          'Latest departure at ends': [la, lb].map(v => formatPrismTime(a.timestamp + v * 1000)).join(' → '),
          'Available activity (min)': [la - ea, lb - eb].map(v => (v / 60).toFixed(2)).join(' → '),
        };
        ground.paths.push({ coords: [at(p, 0), at(q, 0)], color: [30, 103, 108, 155], properties });
        if (!continuous || envelope) continue;
        const l = at(p, z(ea)), r = at(q, z(eb)), u = at(q, z(lb)), v = at(p, z(la));
        curtain(body, l, r, u, v, curtainColor);
        body.paths.push({ coords: [l, r], color: teal, properties });
        if (la - ea > EPS || lb - eb > EPS) body.paths.push({ coords: [v, u], color: blue, properties });
      }
      continue;
    }
    const pts = g.type === 'Point' ? [g.coordinates] : g.type === 'Polygon' ? g.coordinates[0]
      : g.type === 'LineString' ? g.coordinates : [];
    if (!pts.length) continue;
    if (kind === 'classic-cones') {
      const fwd = props.direction === 'forward';
      const layer = fwd ? out.forward : out.backward;
      const apex = fwd ? start : end;
      const ring = pts.map(p => at(p, fwd ? b.alt : a.alt));
      const color: Color = fwd ? [219, 99, 31, 185] : [116, 71, 212, 180];
      paint(layer, ring, color);
      for (let i = 1; i < ring.length; i++) {
        layer.faces.push({ coords: [apex, ring[i-1], ring[i]], color: [...color.slice(0, 3), 24] as Color });
        if (i % 16 === 0) paint(layer, [apex, ring[i]], color);
      }
    } else if (kind === 'classic-slices') {
      if (continuous || (single && props._slice !== view.slice)) continue;
      paint(body, pts.map(p => at(p, z(props.elapsed_sec))), blue, [37, 129, 207, single ? 98 : 30]);
    } else if (kind === 'classic-ppa' || kind === 'network-pna') {
      paint(ground, pts.map(p => at(p, 0)), teal, [3, 144, 125, 36]);
      if (!continuous) continue;
      const windows = props.windows_sec as VertexWindow[];
      const lower = pts.map((p, i) => at(p, z(windows[i][0])));
      const upper = pts.map((p, i) => at(p, z(windows[i][1])));
      if (pts.length === 1) paint(body, [start, end], teal);
      else {
        paint(body, lower, teal);
        if (result.metrics.min_activity_sec > 0) paint(body, upper, blue);
        for (let i = 1; i < pts.length; i++) {
          if (pts.length > 2) {
            body.faces.push({ coords: [start, lower[i-1], lower[i]], color: low });
            body.faces.push({ coords: [end, upper[i], upper[i-1]], color: high });
            if ((i - 1) % 24 === 0) {
              paint(body, [start, lower[i-1]], [5, 130, 120, 88]);
              paint(body, [end, upper[i-1]], [43, 84, 182, 88]);
            }
          }
          curtain(body, lower[i-1], lower[i], upper[i], upper[i-1], [30, 148, 182, 56]);
        }
      }
    }
  }
  if (network && (!continuous || envelope)) {
    const sheetStride = single || selection ? 1 : Math.max(1, Math.ceil(nRoads * count / 180000));
    out.limited ||= sheetStride > 1;
    const roadColor: Color = single ? blue : envelope
      ? [0, 119, 127, nRoads > 300 ? 65 : 150] : teal;
    for (let i = 0; i < count; i++) {
      if (single && view.slice !== i) continue;
      const { lines, points, elapsed } = roadSlice(displayed, i, sheetStride);
      const height = z(elapsed);
      const sheet = !single && out.roadSummary && nRoads > 1000 ? compactSheet(displayed, lines, cos, span) : lines;
      for (const line of sheet) paint(body, line.map(p => at(p, height)), roadColor);
      for (const point of points) paint(body, [at(point, height)], blue);
    }
  }
  return out;
}
