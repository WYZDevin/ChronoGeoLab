import type { DeckLayerDescriptor, MapDataset, MapViewState, SelectedAnchor } from '@/interfaces/map-types';
import { isNetworkModel } from '@/interfaces/prism';
import type { PrismMetrics, PrismPart, PrismResult, PrismView, RoadWindow } from '@/interfaces/prism';
import type { PrismParams } from '@/stores/prism-explorer-slice';
import { displayAnchors, prismFrame, roadSlice } from './prism-geometry';

export function makePrismResult(
  outputs: GeoJSON.FeatureCollection[], params: PrismParams, warnings: string[],
): PrismResult {
  const features = outputs.flatMap(o => o.features);
  const anchors = features.filter(f => f.properties?.prism_model && f.geometry.type === 'Point');
  const pick = (role: string): SelectedAnchor => {
    const f = anchors.find(f => f.properties?.anchor_role === role);
    if (f?.geometry.type !== 'Point') throw new Error('Missing prism anchor. Check the selected research area.');
    const [lng, lat, alt] = f.geometry.coordinates;
    return { lng, lat, alt, timestamp: f.properties!._timestamp, label: f.properties!.anchor_label };
  };
  const pair: PrismResult['anchors'] = [pick('start_anchor'), pick('end_anchor')];
  const summary = anchors[0].properties!;
  const metrics = Object.fromEntries([
    'prism_model', 'total_budget_sec', 'shortest_path_sec', 'max_activity_sec', 'min_activity_sec',
    'time_slices', 'speed_mode', 'speed_kmh', 'speed_factor', 'network_length_m', 'snap_a_m',
    'snap_b_m', 'access_sec',
  ].filter(key => summary[key] != null).map(key => [key, summary[key]])) as unknown as PrismMetrics;
  if (metrics.prism_model === 'classic') {
    metrics.area_m2 = features.find(f => f.properties?._dataset_type === 'classic-ppa')?.properties?.area_m2;
  }
  if (metrics.prism_model !== params.prismMode) throw new Error('The server returned a different prism model.');
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const f of features) {
    const g = f.geometry;
    if (!['network-pna', 'classic-ppa'].includes(f.properties?._dataset_type)) continue;
    const lines = g.type === 'MultiLineString' || g.type === 'Polygon' ? g.coordinates
      : g.type === 'LineString' ? [g.coordinates] : g.type === 'Point' ? [[g.coordinates]] : [];
    for (const points of lines) for (const [x,y] of points) {
      west = Math.min(west, x); south = Math.min(south, y);
      east = Math.max(east, x); north = Math.max(north, y);
    }
  }
  if (!Number.isFinite(west)) throw new Error('No feasible geometry in this research area.');
  return {
    data: { type: 'FeatureCollection', features }, metrics, anchors: pair,
    bounds: [west, south, east, north], warnings,
    settings: {
      prismMode: params.prismMode, speedMode: params.speedMode, minActivityMinutes: params.minActivityMinutes,
      timeSlices: params.timeSlices, ...(params.speedMode === 'custom' ? { customSpeed: params.customSpeed } : {}),
      ...(isNetworkModel(params.prismMode) && params.speedMode !== 'custom' ? {
        speedAdjustment: params.speedAdjustment,
        ...(params.speedAdjustment === 'manual' ? { speedFactor: params.speedFactor } : {}),
      } : {}),
    },
  };
}

export function prismMapGroup(result: PrismResult, id: string) {
  const classic = result.metrics.prism_model === 'classic';
  const hull = result.metrics.prism_model === 'network-hull';
  const label = classic ? 'Classic STP' : hull ? 'Network + Hull' : 'Network-based STP';
  const { data, ...prism } = result;
  const dataset: MapDataset = { id, label, data, prism, fieldSummary: [] };
  const layers: DeckLayerDescriptor[] = [];
  const part = (role: PrismPart, name: string, color: DeckLayerDescriptor['color'], visible = true) =>
    layers.push({
      id: id + '-' + role, datasetId: id, type: 'prism', label: name, color,
      isVisible: visible, opacity: 1, config: { prismPart: role },
    });
  part('ground', classic ? 'Ground projection · PPA' : 'Reachable network · PNA', [0,132,123]);
  if (classic) {
    part('forward', 'Forward cone', [219,99,31], false);
    part('backward', 'Backward cone', [116,71,212], false);
  }
  if (hull) part('envelope', '3D convex hull', [70,130,220]);
  part('body', hull ? 'Reachable roads (3D)' : label, [39,94,195]);
  part('axes', 'Prism time axis', [79,91,111]);
  part('anchors', 'Anchor Points (A/B)', [185,28,28]);
  return { datasets: [dataset], layers };
}

export function prismCamera(result: PrismResult, view: PrismView, showCones = false): MapViewState {
  const [w,s,e,n] = result.bounds;
  const latitude = (s+n)/2;
  const { cos, span, bearing } = prismFrame(result);
  const [, b] = displayAnchors(result, view);
  const diameter = showCones ? (result.metrics.speed_kmh ?? 0) * result.metrics.total_budget_sec / 3.6 * 3 : 0;
  const size = Math.max(span * 1.18, diameter, b.alt * 2.05);
  const canvas = document.getElementById('map-workspace') ?? document.getElementById('deckgl-overlay');
  const width = canvas?.clientWidth || window.innerWidth;
  const height = canvas?.clientHeight || window.innerHeight;
  const pixels = Math.max(150, Math.min(width - 80, height - 120) * .74);
  return {
    longitude: (w+e)/2, latitude, zoom: Math.min(19, Math.log2(40075017 * cos * pixels / (512 * size))),
    pitch: 60, bearing,
  };
}

export function prismExport(result: PrismResult): GeoJSON.FeatureCollection {
  const { data, metrics, anchors } = result;
  const features: GeoJSON.Feature[] = [];
  for (const f of data.features) {
    if (f.properties?._dataset_type === 'classic-cones') continue; // explanatory guides
    if (f.geometry.type !== 'MultiLineString') {
      // The trajectory's z coordinate represents display time, not elevation.
      // Keep the timestamp and z attributes, and export geographic coordinates in 2D.
      if (f.geometry.type === 'Point' && f.geometry.coordinates.length > 2) {
        features.push({ ...f, geometry: { type: 'Point', coordinates: f.geometry.coordinates.slice(0, 2) } });
      } else features.push(f);
      continue;
    }
    const windows = f.properties!.windows_sec as RoadWindow[];
    f.geometry.coordinates.forEach((coordinates, i) => {
      const [ea, la, eb, lb, edge] = windows[i];
      features.push({
        type: 'Feature', geometry: { type: 'LineString', coordinates },
        properties: { _dataset_type: 'network-pna', edge_id: edge,
          earliest_start_sec: ea, latest_start_sec: la, earliest_end_sec: eb, latest_end_sec: lb,
          dwell_start_sec: la-ea, dwell_end_sec: lb-eb },
      });
    });
  }
  if (isNetworkModel(metrics.prism_model)) {
    for (let i=0; i < metrics.time_slices; i++) {
      const { lines, points, elapsed } = roadSlice(result, i);
      const properties = { _dataset_type: 'network-slices', _slice: i, elapsed_sec: elapsed,
        _timestamp: anchors[0].timestamp + elapsed * 1000 };
      if (lines.length) features.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines }, properties });
      if (points.length) features.push({ type: 'Feature', geometry: { type: 'MultiPoint', coordinates: points }, properties });
    }
  }
  return { type: 'FeatureCollection', features };
}
