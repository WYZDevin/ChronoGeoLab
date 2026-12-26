import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { AnimationMode, MapState, MapViewState, PrismAnchorPair } from '@/interfaces/map-types';
import type { PrismDrawing } from '@/interfaces/prism';
import type { Pin } from '@/stores/pin-slice';

export interface MapScene extends Pick<MapState, 'datasets' | 'layers' | 'trajectoryTimeWindow' | 'mapStyle'> {
  progress: number;
  mode: AnimationMode;
  sliceCount: number;
  drawing?: PrismDrawing;
  anchors: PrismAnchorPair;
  pins: Pin[];
  researchArea: FeatureCollection | null;
  researchAreaEnabled: boolean;
  researchAreaVisible: boolean;
}

export interface MapSnapshot extends MapScene {
  viewState: MapViewState;
  width: number;
  height: number;
  attribution: { text: string; href?: string }[];
}

export interface HTMLExportJob {
  jobId: number;
  snapshot: MapSnapshot;
  basemap: Blob | null;
  overlay: Blob;
  script: string;
  css: string;
}
