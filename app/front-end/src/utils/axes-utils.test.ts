import { expect, it } from 'vitest';
import { createSharedAxes } from './axes-utils';

it('renders full and aligned axes when there are more timestamps than the JS argument limit', () => {
  const timestamps = Array.from({ length: 250_000 }, (_, i) => 1_730_000_000_000 + i * 1000);
  const context = {
    timestamps, bounds: { minLng: -79, maxLng: -78, minLat: 43, maxLat: 44 }, totalAltitude: 100,
  };
  const result = createSharedAxes(context);
  expect(result.labels.features.length).toBeGreaterThan(2);
  const aligned = createSharedAxes({ ...context, elapsedMs: timestamps.map(t => t - timestamps[0]) });
  expect(aligned.labels.features.some(f => f.properties?.axis_label_text === 'Z (Elapsed)')).toBe(true);
});
