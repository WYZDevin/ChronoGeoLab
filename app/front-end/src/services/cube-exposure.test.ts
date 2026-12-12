import { afterEach, expect, it, vi } from 'vitest';
import type { FeatureCollection, GeoJSONFeature } from '@/interfaces/data-interfaces';
import { AnalysisEngine } from './analysis-engine';
import parity from './exposure-parity.json';
import { matchExposure } from './cube-exposure';
import { joinCubeExposure, sampleCubeExposure } from './cube-exposure-join';

function point(properties: Record<string, unknown>, x = 0, y = 0): GeoJSONFeature {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [x, y] }, properties };
}
function grid(...features: GeoJSONFeature[]): FeatureCollection {
  return { type: 'FeatureCollection', features };
}
function track(...times: unknown[]): FeatureCollection {
  return grid(...times.map(when => point({ when })));
}

afterEach(() => vi.unstubAllGlobals());

it('agrees with the Python SDK on the ordered exposure samples', async () => {
  const { lon, lat, hour, timestamp, val } = parity.columns;
  const environment = grid(...lon.map((x,i) => point({ hour:hour[i], timestamp:timestamp[i], val:val[i] }, x, lat[i])));
  const points = parity.plan.points.map(([x,y,t]): [number,number,number] => [x,y,t]);
  const result = await sampleCubeExposure({ environment, indicator:'val', plan:{ ...parity.plan, points } });
  expect(result.values).toEqual(parity.expected);
});

it('rejects a clipped result containing only unmatched cells', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
    success: true, outputs: [grid(point({ env_value: null, count: 1, time_slice_index: 0 }))],
  }))));
  const result = await new AnalysisEngine().execute({
    mode: 'backend', toolId: 'space-time-cube', attributes: { time: 'when' },
    options: { envField: 'noise', envDatasetData: grid(point({ hour: 10, noise: 0 })) },
    data: track('2025-01-01T10:00Z', '2025-01-01T11:00Z'),
  });
  expect(result.success).toBe(false);
  expect(result.error).toMatch(/research area/);
});

it('matches exact UTC dates before daily hours, including offsets and mixed Unix units', async () => {
  const trajectory = track(
    '2025-01-01 10:01:00', '1/2/2025 10:59', '2025-01-02T04:45:00-0530',
    1735725600, '1735729200', 1735729200000, '1735725600000', 0, null, '2025-02-30T10:00Z',
  );
  const environment = grid(
    point({ timestamp: '2025-01-02T10:00Z', hour: 10, noise: '90' }),
    point({ timestamp: '2025-01-01T11:00:00+01:00', hour: 11, noise: 10 }),
    point({ hour: '11', noise: 11 }),
    point({ timestamp: '0', noise: 0 }),
  );
  const result = await joinCubeExposure({ trajectory, timeField: 'when', environment });
  expect(result.features.map(f => f.properties?.env_exposure)).toEqual([10, 90, 90, 10, 11, 11, 10, 0, null, null]);
  expect(trajectory.features[0].properties).not.toHaveProperty('env_exposure');
});

it('repeats hour-only profiles without promoting a timestamp to other days', () => {
  const trajectory = track('2025-01-01 10:00', '2025-01-02 10:00', '2025-01-01 11:00', '2025-01-02 11:00');
  const environment = grid(
    point({ timestamp: 1735725600, hour: 10, value: 30 }), point({ hour: 11, value: 0 }),
  );
  expect([...matchExposure({ trajectory, timeField: 'when', environment })]).toEqual([30, NaN, 0, 0]);
});

it('returns the same nearest grid values and tie order as a full scan', () => {
  const readings = Array.from({ length: 401 }, (_, i) => [i % 20, Math.floor(i / 20)]);
  const queries = Array.from({ length: 121 }, (_, i) => [i * 13 % 22 + 0.5, i * 41 % 17 - 0.125]);
  const environment = grid(...readings.map(([x, y], i) => point({ hour: 10, value: i }, x, y)));
  const trajectory = grid(...queries.map(([x, y]) => point({ when: '2025-01-01 10:00' }, x, y)));
  const values = matchExposure({ trajectory, timeField: 'when', environment, indicator: 'value' });
  expect([...values]).toEqual(queries.map(([x, y]) => {
    const distances = readings.map(([rx, ry]) => (x - rx) ** 2 + (y - ry) ** 2);
    return distances.indexOf(Math.min(...distances));
  }));
});

it.each([
  [grid(), /unavailable/],
  [grid(point({ hour: 10, noise: ' ' }), point({ hour: 10, noise: null })), /numeric/],
  [grid(point({ hour: 10, other: 13 })), /numeric/],
  [grid(point({ hour: 24, noise: 5 })), /timestamp/],
  [grid(point({ timestamp: 'bogus', hour: 10, noise: 50 })), /timestamp/],
  [grid(point({ timestamp: '2025-01-02T10:00Z', hour: 10, noise: 50 })), /No environmental readings matched/],
] as const)('stops invalid exposure requests locally (%s)', async (environment, error) => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const result = await new AnalysisEngine().execute({
    mode: 'backend', toolId: 'space-time-cube', attributes: { time: 'when' },
    options: { envDataset: 'grid', envDatasetData: environment, envField: 'noise' },
    data: track('2025-01-01T10:00Z'),
  });
  expect(result.success).toBe(false);
  expect(result.error).toMatch(error);
  expect(fetch).not.toHaveBeenCalled();
});

it('distinguishes true zeros, missing hours, invalid readings and out-of-range samples', async () => {
  const environment = grid(
    point({ hour: 10, value: 12 }), point({ timestamp: '2025-01-01T10:00:00Z', value: 0 }),
    point({ hour: 11, value: 47 }, 0.03), point({ hour: 12, value: null }),
  );
  const t = Date.parse('2025-01-01T10:35:00Z') / 1000;
  const result = await sampleCubeExposure({
    environment, indicator: 'value',
    plan: { planId: 'a', maxMatchMeters: 2000, points: [0, 1, 2, 3, 24].map(h => [0, 0, t + h * 3600]) },
  });
  expect(result).toEqual({ planId: 'a', values: [0, 'too_far', 'invalid_value', null, 12] });
});

it('uses a local metric distance at the sample latitude when ranking and limiting matches', async () => {
  const longitude = point({ hour: 0, value: 12 }, 0.01);
  longitude.geometry.coordinates[1] = 60;
  const latitude = point({ hour: 0, value: 40 });
  latitude.geometry.coordinates[1] = 60.006;
  const environment = grid(longitude, latitude, ...Array.from({ length: 60 }, (_, i) => point({ hour: 0, value: i }, i)));
  const result = await sampleCubeExposure({
    environment, indicator: 'value', plan: { planId: 'b', maxMatchMeters: 600, points: [[0, 60, 0]] },
  });
  expect(result.values).toEqual([12]);
});
