export interface MapViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
  transitionDuration?: number;
}

export interface CubeTimeline {
  density?: { times: number[]; occupied: boolean[]; alignedOrigin?: number };
  count: number;
  height: number;
  ranges: Record<number, string>;
}

export interface DeckLayerDescriptor {
  cubeTimeline?: CubeTimeline;
  id: string;
  type: 'prism' | 'geojson' | 'scatterplot' | 'path' | 'text' | 'column' | 'line';
  datasetId: string;
  label: string;
  isVisible: boolean;
  opacity: number;
  color: [number, number, number];
  config: Record<string, unknown>;
  visualChannels?: Record<string, unknown>;
  /** ID of the main 3D dataset shared by this run's trajectory and stay layers. */
  trajectoryGroupId?: string;
  hiddenUserIds?: string[];
}

export interface MapDataset {
  prism?: Omit<import('./prism').PrismResult, 'data'>;
  id: string;
  label: string;
  data: GeoJSON.FeatureCollection;
  fieldSummary: { name: string; type: string }[];
}

export interface SelectedAnchor {
  manualTime?: boolean;
  trajectoryId?: string;
  userId?: string;
  lng: number;
  lat: number;
  alt: number;
  timestamp: number;
  label: string;
}

export type PrismAnchorSlot = 'A' | 'B';
export type PrismAnchorPair = [SelectedAnchor | null, SelectedAnchor | null];

export type AnimationMode = 'progressive' | 'window';

export interface TrajectoryTimeWindow {
  groupId: string;
  startMs: number;
  endMs: number;
}

export interface TrajectorySegment {
  source: [number, number, number];
  target: [number, number, number];
  properties: Record<string, unknown>;
  endMs?: number;
}

export interface AnimationState {
  /** Whether the time animation is currently playing */
  isPlaying: boolean;
  /** Current time progress (0 = start, 1 = end of time range) */
  currentProgress: number;
  /** Playback speed multiplier (e.g. 0.5, 1, 2, 4) */
  speed: number;
  /** Number of discrete time slices (auto-computed: 1 per hour). 0 = smooth. */
  sliceCount: number;
  /** progressive = show 0..T, window = show only features at slice T */
  mode: AnimationMode;
  /** Whether to restart from 0 when reaching the end */
  loop: boolean;
}

export interface MapState {
  viewState: MapViewState;
  mapStyle: 'positron' | 'dark-matter' | 'satellite';
  datasets: Record<string, MapDataset>;
  layers: DeckLayerDescriptor[];
  /** The selected A and B slots, in that order. */
  selectedAnchors: PrismAnchorPair;
  /** Time-based animation controls for 3D trajectory */
  animation: AnimationState;
  trajectoryTimeWindow: TrajectoryTimeWindow | null;
}
