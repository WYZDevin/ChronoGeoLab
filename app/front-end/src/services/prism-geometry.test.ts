import { describe, expect, it } from 'vitest';
import type { PrismResult, RoadWindow } from '@/interfaces/prism';
import { DEFAULT_PRISM_PARAMS, DEFAULT_PRISM_VIEW } from '@/stores/prism-explorer-slice';
import { normalizeBackendResponse } from './backend-normalizer';
import { cutWindow, displayAnchors, drawPrism, roadSlice } from './prism-geometry';
import { convexHull } from './prism-hull';
import { compactSheet, displayRoads } from './prism-road-display';
import { makePrismResult, prismExport, prismMapGroup } from './prism-result';

const metrics = {
  prism_model: 'network-based', total_budget_sec: 600, shortest_path_sec: 400,
  max_activity_sec: 200, min_activity_sec: 0, time_slices: 7, speed_mode: 'custom',
  speed_factor: 1, snap_a_m: 0, snap_b_m: 0, access_sec: 0, network_length_m: 500,
};
const anchors = [0, 1].map(i => ({
  type: 'Feature', geometry: { type: 'Point', coordinates: [4 * i, 0, 130 + 300 * i] },
  properties: { _dataset_type: 'prism-anchors', _timestamp: i * 600000, ...metrics,
    anchor_role: i ? 'end_anchor' : 'start_anchor', anchor_label: i ? 'B' : 'A' },
}));
const windows: RoadWindow[] = [[0, 200, 200, 400, 0], [200, 400, 400, 600, 1], [200, 400, 300, 300, 2]];
function junction(times = windows, roadTiers?: number[]): PrismResult {
  const raw = { outputs: [
    { features: [{
      type: 'Feature', properties: { _dataset_type: 'network-pna', windows_sec: times, road_tiers: roadTiers },
      geometry: { type: 'MultiLineString', coordinates: [
        [[0, 0], [2, 0]], [[2, 0], [4, 0]], [[2, 0], [2, 1]],
      ] },
    }] },
    { features: anchors },
  ] };
  const { outputs } = normalizeBackendResponse(raw, 'space-time-prism');
  return makePrismResult(outputs, { ...DEFAULT_PRISM_PARAMS, prismMode: 'network-based', speedMode: 'custom',
    customSpeed: 3.6, timeSlices: 7 }, []);
}

describe('continuous road windows', () => {
  it('uses the same position for both constraints, including point intersections', () => {
    expect(cutWindow(windows[0], 30)).toEqual([0, .15]);
    expect(cutWindow(windows[0], 300)).toEqual([.5, 1]);
    expect(cutWindow(windows[0], 500)).toBeNull();
    expect(cutWindow([0, 0, 400, 400, 1], 200)).toEqual([.5, .5]);
    expect(cutWindow([400, 400, 0, 0, 1], 200)).toEqual([.5, .5]);
    expect(cutWindow([400, 600, 400, 600, 1], 400)).toEqual([0, 1]);
  });

  it('keeps the tapered branch and removes duplicate junction points from cuts', () => {
    const result = junction();
    expect(roadSlice(result, 0).points).toEqual([[0, 0]]);
    expect(roadSlice(result, 2)).toEqual({ lines: [[[0, 0], [2, 0]]], points: [], elapsed: 200 });
    expect(roadSlice(result, 3).lines).toEqual([[[1, 0], [2, 0]], [[2, 0], [3, 0]], [[2, 0], [2, 1]]]);
    expect(roadSlice(result, 6).points).toEqual([[4, 0]]);
    expect(drawPrism(result, DEFAULT_PRISM_VIEW).body.faces).toHaveLength(5);
    const frame = drawPrism(result, { ...DEFAULT_PRISM_VIEW, mode: 'single', slice: 3 });
    expect(frame.body.paths.map(p => p.coords)).toEqual(roadSlice(result, 3).lines.map(l => l.map(xy => [...xy, 280])));
    expect(frame.ground.paths.every(p => p.coords.every(c => c[2] === 0))).toBe(true);
  });

  it('exports actual windows and preserves the source when changing the vertical scale', () => {
    const result = junction();
    const original = prismExport(result);
    expect(result.metrics).toEqual(metrics);
    expect(original.features.find(f => f.properties?.anchor_role === 'end_anchor')?.geometry)
      .toEqual({ type: 'Point', coordinates: [4, 0] });
    expect(displayAnchors(result, { ...DEFAULT_PRISM_VIEW, focus: true, scale: 2 })[0].alt).toBe(0);
    expect(result.anchors.map(p => p.alt)).toEqual([130, 430]);
    expect(prismExport(result)).toEqual(original);
    const interval = original.features.find(f => f.properties?.edge_id === 2);
    expect(interval?.properties).toMatchObject({ earliest_start_sec: 200, latest_end_sec: 300, dwell_end_sec: 0 });
    expect(original.features.filter(f => f.properties?._dataset_type === 'network-slices')).toHaveLength(7);
    const { layers, datasets } = prismMapGroup(result, 'test');
    expect(datasets).toHaveLength(1);
    expect(layers.map(l => l.config.prismPart)).toEqual(['ground', 'body', 'axes', 'anchors']);
  });

  it('keeps both endpoint windows in coordinate order on the ground and on the 3D boundaries', () => {
    const descending: RoadWindow = [25.1, 348.85, 21.4, 345.15, 225465];
    const frame = drawPrism(junction([descending, ...windows.slice(1)]), DEFAULT_PRISM_VIEW);
    expect(frame.ground.paths[0].roadWindow).toEqual(descending);
    expect(frame.body.paths.filter(p => p.roadWindow?.[4] === 225465).map(p => p.roadWindow))
      .toEqual([descending, descending]);
  });

  it('rejects mismatched geometry and timing arrays', () => {
    expect(() => junction(windows.slice(1))).toThrow(/time windows/);
    expect(() => junction(windows, [2, 3])).toThrow(/road tiers/);
  });
});

describe('driving road detail', () => {
  it('keeps the local A–B route but removes the side street consistently, including playback', () => {
    const result = junction(windows, [2, 5, 6]);
    result.metrics.speed_mode = 'driving';
    const original = prismExport(result);
    const main = { ...DEFAULT_PRISM_VIEW, roadDetail: 'main' as const };
    expect(drawPrism(result, DEFAULT_PRISM_VIEW).ground.paths).toHaveLength(3);
    const curtains = drawPrism(result, main);
    expect(curtains.roadSummary).toEqual({ shown: 2, total: 3 });
    expect(curtains.body.faces).toHaveLength(4);
    expect(curtains.ground.paths.map(p => p.roadWindow?.[4])).toEqual([0, 1]);
    result.metrics.prism_model = 'network-hull';
    const view = { ...main, mode: 'single' as const, slice: 3 };
    const frame = drawPrism(result, view);
    const all = drawPrism(result, { ...view, roadDetail: 'all' });
    expect(all.body.paths).toHaveLength(3);
    expect(frame.body.paths).toHaveLength(2);
    expect(frame.ground.paths).toHaveLength(2);
    expect(drawPrism(result, view, true).body).toEqual(frame.body);
    expect(frame.activeHull).toEqual([[1, 0, 280], [3, 0, 280], [2, 1, 280]]);
    expect(frame.envelope).toEqual(all.envelope);
    expect(prismExport(result)).toEqual(original);
  });

  it('prunes dense local roads by class, preserving ramps, access and fastest-path fragments', () => {
    const result = junction();
    result.metrics.speed_mode = 'driving';
    const road = result.data.features[0];
    if (road.geometry.type !== 'MultiLineString') throw new Error('Expected road sections');
    const n = 15_010;
    road.geometry.coordinates = Array(n).fill([[1, 0], [1, 1]]);
    const ws: RoadWindow[] = Array.from({ length: n }, (_, i) => [100, 240, 120, 220, i]);
    ws[0][4] = -1;
    ws[7] = [100, 300, 200, 400, 7];
    road.properties!.windows_sec = ws;
    const tiers = Array(n).fill(6);
    tiers[8] = 1;
    tiers[10] = 2;
    tiers[11] = 2;
    road.properties!.road_tiers = tiers;
    const selected = displayRoads(result, 'auto');
    expect(selected.shown).toBe(5);
    expect(selected.roads.data.features.find(f => f.geometry.type === 'MultiLineString')
      ?.properties?.windows_sec.map((w: RoadWindow) => w[4])).toEqual([-1, 7, 8, 10, 11]);
    expect(displayRoads(result, 'auto')).toBe(selected);
    expect(displayRoads(result, 'all').roads).toBe(result);
  });

  it('retains all-local input and never joins over a gap, junction or bend', () => {
    const result = junction(windows, [5, 5, 5]);
    result.metrics.speed_mode = 'driving';
    expect(displayRoads(result, 'main').shown).toBe(3);
    const line = (x: number, y: number, end: number, h = y): [[number, number], [number, number]] =>
      [[x, y], [end, h]];
    const streets = result.data.features[0];
    if (streets.geometry.type !== 'MultiLineString') throw new Error('Expected road sections');
    streets.geometry.coordinates.push(line(4, 0, 5));
    expect(compactSheet(result, [line(0, 0, 2), line(2, 0, 4), line(4, 0, 5)], 1, 10000))
      .toEqual([line(0, 0, 2), line(2, 0, 5)]);
    expect(compactSheet(result, [line(2, 0, 4), line(4.01, 0, 5)], 1, 10000)).toHaveLength(2);
    expect(compactSheet(result, [line(2, 0, 4), line(4, 0, 5, 1)], 1, 10000)).toHaveLength(2);
  });

  it('matches independent full-network hulls for complete and partial intervals', () => {
    const result = junction();
    result.metrics.prism_model = 'network-hull';
    const road = result.data.features[0];
    if (road.geometry.type !== 'MultiLineString') throw new Error('Expected road sections');
    const times: RoadWindow[] = [...windows, [100, 500, 100, 500, 3], [300, 300, 400, 400, 4]];
    road.properties!.windows_sec = times;
    road.geometry.coordinates.push([[1, 2], [2, 3]], [[3, 3], [1, 2]]);
    for (let i = 1; i < 6; i++) {
      const { lines, points } = roadSlice(result, i);
      const expected = convexHull([...lines.flat(), ...points]);
      const frame = drawPrism(result, { ...DEFAULT_PRISM_VIEW, mode: 'single', slice: i });
      expect(frame.activeHull?.map(p => p.slice(0, 2))).toEqual(expected.length >= 3 ? expected : undefined);
    }
  });
});

it('connects Classic boundaries to each apex and keeps guide cones out of exports', () => {
  const result = junction();
  result.metrics.prism_model = 'classic';
  const polygon: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[-1, 0], [2, 2], [5, 0], [2, -2], [-1, 0]]] };
  result.data = { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: polygon, properties: { _dataset_type: 'classic-ppa',
      windows_sec: [[100, 100], [300, 300], [500, 500], [300, 300], [100, 100]] } },
    { type: 'Feature', geometry: polygon, properties: { _dataset_type: 'classic-cones', direction: 'forward' } },
  ] };
  const frame = drawPrism(result, DEFAULT_PRISM_VIEW);
  expect(frame.body.faces).toHaveLength(8);
  expect(frame.body.faces.map(f => f.coords[0][2])).toEqual([130, 430, 130, 430, 130, 430, 130, 430]);
  expect(frame.forward.faces).toHaveLength(4);
  expect(prismExport(result).features).toHaveLength(1);
  expect(prismMapGroup(result, 'test').layers.filter(l => !l.isVisible).map(l => l.config.prismPart)).toEqual(['forward', 'backward']);
});

describe('Network + Hull', () => {
  it('lofts the clipped roads into an independent visual envelope without changing the analysis', () => {
    const result = junction();
    const expected = prismExport(result);
    result.metrics.prism_model = 'network-hull';
    const frame = drawPrism(result, DEFAULT_PRISM_VIEW);
    expect(frame.envelope.faces.length).toBeGreaterThan(0);
    expect(frame.envelope.faces.some(f => f.coords[0][2] === 130)).toBe(true);
    expect(frame.envelope.faces.some(f => f.coords[0][2] === 430)).toBe(true);
    expect(frame.body.faces).toHaveLength(0);
    expect(frame.body.paths.every(p => p.coords[0][2] === p.coords[1][2])).toBe(true);
    expect(frame.ground.paths).toHaveLength(3);
    const { layers } = prismMapGroup(result, 'hull');
    expect(layers.map(l => l.config.prismPart)).toEqual(['ground', 'envelope', 'body', 'axes', 'anchors']);
    expect(prismExport(result)).toEqual(expected);
  });

  it('highlights only the current clipped hull during playback and clears it at the apex', () => {
    const result = junction();
    result.metrics.prism_model = 'network-hull';
    const view = { ...DEFAULT_PRISM_VIEW, mode: 'single' as const, slice: 3 };
    const frame = drawPrism(result, view);
    expect(frame.activeHull).toEqual([[1, 0, 280], [3, 0, 280], [2, 1, 280]]);
    expect(frame.body.paths.map(p => p.coords.map(c => c.slice(0, 2)))).toEqual(roadSlice(result, 3).lines);
    const end = drawPrism(result, { ...view, slice: 6 }, true);
    expect(end.activeHull).toBeUndefined();
    expect(end.body.points[0].coords[0]).toEqual([4, 0, 430]);
    expect(end.envelope.faces).toHaveLength(0);
    const sheets = drawPrism(result, { ...view, mode: 'slices' });
    expect(sheets.envelope.paths.length).toBeGreaterThan(0);
    expect(sheets.envelope.faces).toHaveLength(0);
  });

  it('shows the original time windows when a straight-line network has no hull area', () => {
    const result = junction();
    result.metrics.prism_model = 'network-hull';
    const road = result.data.features[0];
    if (road.geometry.type !== 'MultiLineString') throw new Error('Expected road sections');
    road.geometry.coordinates = road.geometry.coordinates.slice(0, 2);
    road.properties!.windows_sec = windows.slice(0, 2);
    const frame = drawPrism(result, DEFAULT_PRISM_VIEW);
    expect(frame.flatNetwork).toBe(true);
    expect(frame.envelope.faces).toHaveLength(0);
    expect(frame.body.faces).toHaveLength(4);
  });

  it('uses interior samples for a two-slice shell without adding export times', () => {
    const result = junction();
    result.metrics.prism_model = 'network-hull';
    result.metrics.time_slices = 2;
    const frame = drawPrism(result, DEFAULT_PRISM_VIEW);
    expect(frame.envelope.faces.length).toBeGreaterThan(0);
    expect(frame.envelope.paths).toHaveLength(0);
    const slices = prismExport(result).features.filter(f => f.properties?._dataset_type === 'network-slices');
    expect(slices.map(f => f.properties?.elapsed_sec)).toEqual([0, 600]);
  });
});
