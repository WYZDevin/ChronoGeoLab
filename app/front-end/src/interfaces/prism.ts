import type { SelectedAnchor } from './map-types';

export const PRISM_TOOL_ID = 'space-time-prism';

export type PrismModel = 'classic' | 'network-based' | 'network-hull';

export function isNetworkModel(mode: string): mode is 'network-based' | 'network-hull' {
  return mode === 'network-based' || mode === 'network-hull';
}

export type PrismPart = 'envelope' | 'body' | 'ground' | 'forward' | 'backward' | 'axes' | 'anchors';
export type RoadDetail = 'auto' | 'main' | 'all';
export type PrismView = {
  mode: 'continuous' | 'slices' | 'single';
  slice: number;
  focus: boolean;
  scale: number;
  trajectory: boolean;
  roadDetail: RoadDetail;
};

export interface PrismMetrics {
  prism_model: PrismModel;
  total_budget_sec: number;
  shortest_path_sec: number;
  max_activity_sec: number;
  min_activity_sec: number;
  time_slices: number;
  speed_mode: string;
  speed_kmh?: number;
  area_m2?: number;
  speed_factor?: number;
  network_length_m?: number;
  snap_a_m?: number;
  snap_b_m?: number;
  access_sec?: number;
}

export function hasRoadDetail(metrics: PrismMetrics): boolean {
  return isNetworkModel(metrics.prism_model) && ['driving', 'transit'].includes(metrics.speed_mode);
}

// Seconds relative to the earlier anchor, then the source edge (-1/-2 for access).
export type RoadWindow = [firstEarliest: number, firstLatest: number, lastEarliest: number, lastLatest: number, edgeId: number];
export type VertexWindow = [number, number];
export type Position = [number, number, number];
export type Color = [number, number, number, number];
export type Mark = {
  coords: Position[];
  color: Color;
  roadWindow?: RoadWindow;
};

export interface PrismResult {
  metrics: PrismMetrics;
  anchors: [SelectedAnchor, SelectedAnchor];
  data: GeoJSON.FeatureCollection;
  bounds: [number, number, number, number];
  warnings: string[];
  settings: Record<string, string | number>;
}

export type Marks = { faces: Mark[]; paths: Mark[]; points: Mark[] };
export type PrismDrawing = Record<PrismPart, Marks> & {
  labels: { position: Position; text: string }[];
  anchorsPair: [SelectedAnchor, SelectedAnchor];
  limited: boolean;
  roadSummary?: { shown: number; total: number };
  activeHull?: Position[];
  flatNetwork?: boolean;
};
