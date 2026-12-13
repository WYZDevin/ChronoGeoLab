import type { SelectedAnchor } from './map-types';

export const PRISM_TOOL_ID = 'space-time-prism';

export const PRISM_MODEL = 'network-hull' as const;

export type PrismPart = 'envelope' | 'body' | 'ground' | 'axes' | 'anchors';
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
  prism_model: typeof PRISM_MODEL;
  total_budget_sec: number;
  shortest_path_sec: number;
  max_activity_sec: number;
  min_activity_sec: number;
  time_slices: number;
  speed_mode: string;
  speed_factor: number;
  network_length_m: number;
  snap_a_m: number;
  snap_b_m: number;
  access_sec?: number;
}

export function hasRoadDetail(metrics: PrismMetrics): boolean {
  return ['driving', 'transit'].includes(metrics.speed_mode);
}

// Seconds relative to the earlier anchor, then the source road edge ID.
export type RoadWindow = [firstEarliest: number, firstLatest: number, lastEarliest: number, lastLatest: number, edgeId: number];
export type Position = [number, number, number];
export type Color = [number, number, number, number];
export type Mark = {
  coords: Position[];
  color: Color;
  roadWindow?: RoadWindow;
  sliceTimeMs?: number;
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
