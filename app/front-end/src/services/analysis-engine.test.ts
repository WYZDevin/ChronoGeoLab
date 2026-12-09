import { afterEach, expect, it, vi } from 'vitest';
import { AnalysisEngine } from './analysis-engine';
import { TimeGeographyTool } from '@/tools/time-geography-tool';

afterEach(() => vi.unstubAllGlobals());

it('sends trajectory stay gaps in milliseconds and preserves stay times in the result', async () => {
  const stay = {
    _dataset_type: 'stay-point',
    _stay_start_ms: 1736935200000,
    _stay_end_ms: 1736935500000,
    _stay_duration: 300,
    _timestamp: 1736935350000,
    _original_timestamp_ms: '1737799350000',
  };
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
    success: true,
    outputs: [{
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [0, 0, 10] },
        properties: stay,
      }],
    }],
  })));
  vi.stubGlobal('fetch', fetchMock);
  const options = Object.fromEntries(
    new TimeGeographyTool().getOptionSchema().map(option => [option.key, option.defaultValue]),
  );
  options.visualizeStay = true;

  const result = await new AnalysisEngine().execute({
    toolId: 'time-geography',
    mode: 'backend',
    data: { type: 'FeatureCollection', features: [] },
    options,
    attributes: { time: 'timestamp' },
  });

  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toMatch(/\/api\/v1\/tools\/time-geography\/execute$/);
  expect(JSON.parse(String(init?.body)).options).toMatchObject({
    timeWindow: 900_000,
    minStayMinutes: 5,
    stayDistanceThreshold: 100,
    includeLastStay: false,
  });
  expect(options.timeWindow).toBe(0.25);
  expect(result.success).toBe(true);
  expect(result.outputs[0].features[0].properties).toMatchObject({
    ...stay,
    _original_timestamp_ms: 1737799350000,
    _dataset_type: 'stay-points',
  });
});
