import { afterEach, describe, expect, it, vi } from 'vitest';
import { describePolygons, encodePolygons } from './polygon-data';
import { backendApiService } from './backend-api-service';
import { inspectEnvironment } from './polygon-exposure';

function zones(...properties: GeoJSON.GeoJsonProperties[]): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: properties.map(p => ({
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0,0], [1,0], [0,1], [0,0]]] }, properties: p,
  })) };
}

afterEach(() => vi.unstubAllGlobals());

describe('polygon exposure', () => {
  it('accepts zeroes and later numeric columns, keeping hour out of the indicators', () => {
    const data = zones({ reading: 0, hour: 0, group: 'north' }, { other: '1.2', hour: 1, reading: null });
    expect(describePolygons(data)).toEqual({ fields: ['reading', 'other'], hourly: true, count: 2 });
    expect(() => describePolygons(zones({ name: 'site', humidity: ' ' }))).toThrow(/numeric/);
    expect(() => describePolygons(zones())).toThrow(/nonempty/);
  });

  it('does not silently mix static and hourly polygons', () => {
    expect(() => describePolygons(zones({ hour: 3, v: 0 }, { v: 1 }))).toThrow(/every polygon/);
    for (const hour of [true, -1, 0.5, 24, 'not set', null]) {
      expect(() => describePolygons(zones({ hour, v: 10 }))).toThrow(/0 to 23/);
    }
  });

  it('omits labels, unused fields and display heights, preserving missing values', async () => {
    const data = zones({ pm: 0, notes: 'private' }, { pm: '', other: 1 }, { pm: false });
    const track: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [{
      type: 'Feature', properties: {
        _dataset_type: 'prism-anchors', _timestamp: 10, anchor_role: 'start_anchor', time_slices: 2,
        anchor_label: 'home', input_lng: 3,
      }, geometry: { type: 'Point', coordinates: [0, 1, 20] },
    }] };
    const encoded = encodePolygons(data, { action: 'encode', kind: 'prism', jobId: 1,
      input: data, indicator: 'pm', averaging: 'arithmetic', track });
    const result = JSON.parse(await encoded.text());
    expect(result.environment.features.map((f: GeoJSON.Feature) => f.properties)).toEqual([
      { pm: 0 }, { pm: null }, { pm: null },
    ]);
    expect(result.track.features[0].geometry.coordinates).toEqual([0,1]);
    expect(result.track.features[0].properties).toEqual({
      _dataset_type: 'prism-anchors', _timestamp: 10, anchor_role: 'start_anchor', time_slices: 2,
    });
  });

  it('cancels before opening a worker and explains an older GIS backend', async () => {
    await expect(inspectEnvironment(zones(), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not found', {status: 404})));
    expect(await backendApiService.polygonExposure(new Blob(), new AbortController().signal))
      .toMatchObject({ error: expect.stringMatching(/update/i) });
  });
});
