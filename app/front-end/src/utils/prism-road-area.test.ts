import { describe, expect, it } from 'vitest';
import { DEFAULT_PRISM_PARAMS } from '@/stores/prism-explorer-slice';
import { drivingArea, DRIVING_LIMIT_KM2, roadBoundary } from './prism-road-area';

const car = { ...DEFAULT_PRISM_PARAMS, speedMode: 'driving' };
const a = { lat: 43.545, lng: -79.665, alt: 0, timestamp: 1, label: 'A' };
const b = { ...a, lat: 43.553, lng: -79.64, timestamp: 7200001, label: 'B' };

describe('Driving search area', () => {
  it('previews the initial area, without changing the two-hour budget or the order of the points', () => {
    const local = drivingArea(a, b, car, 'adaptive')!;
    expect(local.margin).toBe(10);
    expect(local.km2).toBeCloseTo(459.8, 0);
    expect(drivingArea(b, a, car, 'adaptive')).toEqual(local);
    const [w, s, e, n] = local.bounds;
    expect(w).toBeLessThan(a.lng);
    expect(s).toBeLessThan(a.lat);
    expect(e).toBeGreaterThan(b.lng);
    expect(n).toBeGreaterThan(b.lat);
    expect(local.boundary.features[0].geometry.coordinates[0]).toEqual([[w,s],[e,s],[e,n],[w,n],[w,s]]);
  });

  it('marks only the area being fetched and leaves gaps between covered boxes', () => {
    const tiles = roadBoundary([[0, 1, 2, 3], [4, 5, 6, 7]], [8, 9, 10, 11]).features;
    expect(tiles).toHaveLength(3);
    expect(tiles.map(t => t.properties?.loading)).toEqual([undefined, undefined, true]);
    expect(tiles[0].geometry.coordinates[0]).toEqual([[0,1],[2,1],[2,3],[0,3],[0,1]]);
    expect(drivingArea(a, b, DEFAULT_PRISM_PARAMS, 10)).toBeNull();
  });

  it('honours custom margins and leaves an excessive custom area visible for validation', () => {
    expect(drivingArea(a, { ...b, lng: a.lng, lat: a.lat }, car, 4)?.km2).toBeCloseTo(64);
    expect(drivingArea(a, b, car, 80)!.km2).toBeGreaterThan(DRIVING_LIMIT_KM2);
    const diagonal = drivingArea(a, { ...b, lat: a.lat + 1.33, lng: a.lng + 1.85 }, car, 'adaptive')!;
    expect(diagonal.margin).toBe(10);
    expect(diagonal.km2).toBeGreaterThan(DRIVING_LIMIT_KM2);
  });
});
