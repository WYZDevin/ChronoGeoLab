import { afterEach, expect, it, vi } from 'vitest';
import { backendApiService } from './backend-api-service';
import { normalizeBackendResponse } from './backend-normalizer';

afterEach(() => vi.unstubAllGlobals());

const box = [-79.5, 43.55, -79.25, 43.75];
const event = { phase: 'loading', round: 1, areaKm2: 0, boxes: [], nextBox: box };

async function stream(text: string, update = vi.fn()) {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
      controller.close();
    },
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, {
    headers: { 'Content-Type': 'application/x-ndjson' },
  })));
  return backendApiService.executeTool('space-time-prism', {}, { roadSearch: 'adaptive' },
    undefined, undefined, undefined, undefined, undefined, update);
}

it('reads split progress and UTF-8 records, ignoring keep-alive lines', async () => {
  const update = vi.fn();
  const result = { success: false, outputs: [], error: 'Area limit in km² reached' };
  const data = await stream('\n' + JSON.stringify({ progress: event }) + '\n\n' + JSON.stringify(result) + '\n', update);
  expect(update).toHaveBeenCalledExactlyOnceWith(event);
  expect(data).toEqual(result);
});

it('rejects malformed progress before passing boundaries to the map', async () => {
  const update = vi.fn();
  const result = await stream(JSON.stringify({ progress: { ...event, nextBox: [0, 1] } }) + '\n', update);
  expect(result.success).toBe(false);
  expect(update).not.toHaveBeenCalled();
});

it('rejects a verified flag without the complete coverage record', () => {
  const raw = { outputs: [{ features: [{ properties: {
    _dataset_type: 'prism-anchors', prism_model: 'network-hull', road_search: 'adaptive',
    coverage_status: 'complete', coverage_area_km2: 123, coverage_rounds: 2, coverage_boxes: [box],
  } }] }] };
  expect(() => normalizeBackendResponse(raw, 'space-time-prism')).toThrow(/coverage is incomplete/);
});
