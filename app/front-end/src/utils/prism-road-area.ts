import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { SelectedAnchor } from '@/interfaces/map-types';
import type { PrismParams } from '@/stores/prism-explorer-slice';
import type { RoadBox } from '@/interfaces/prism';

// A number selects a fixed margin in kilometres around the two anchors.
export type RoadSearch = 'adaptive' | number;
export const DEFAULT_MARGIN_KM = 10;
export const DRIVING_LIMIT_KM2 = 25_000;

export interface LocalRoadArea {
  margin: number;
  bounds: RoadBox;
  boundary: FeatureCollection;
  km2: number;
}

export function roadBoundary(boxes: RoadBox[], next?: RoadBox | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (next ? [...boxes, next] : boxes).map(([w, s, e, n], i) => ({
      type: 'Feature', properties: i === boxes.length ? { loading: true } : {},
      geometry: { type: 'Polygon', coordinates: [[[w,s], [e,s], [e,n], [w,n], [w,s]]] },
    })),
  };
}

/** Preview the adaptive seed or the fixed area. Only fixed areas constrain routing. */
export function drivingArea(
  a: SelectedAnchor, b: SelectedAnchor, params: PrismParams, search: RoadSearch,
): LocalRoadArea | null {
  if (params.speedMode !== 'driving') return null;
  const margin = search === 'adaptive' ? DEFAULT_MARGIN_KM : search;
  const kmPerLon = 111 * Math.max(0.1, Math.cos((a.lat + b.lat) * Math.PI / 360));
  const west = Math.max(-180, Math.min(a.lng, b.lng) - margin / kmPerLon);
  const east = Math.min(180, Math.max(a.lng, b.lng) + margin / kmPerLon);
  const south = Math.max(-90, Math.min(a.lat, b.lat) - margin / 111);
  const north = Math.min(90, Math.max(a.lat, b.lat) + margin / 111);
  const bounds: RoadBox = [west, south, east, north];
  return {
    margin, bounds, boundary: roadBoundary([bounds]),
    km2: (east - west) * kmPerLon * (north - south) * 111,
  };
}
