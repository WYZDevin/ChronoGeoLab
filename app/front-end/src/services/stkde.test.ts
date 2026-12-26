import { expect, it } from 'vitest';
import { prepareVisualization } from '@/components/deck-adapter';
import { PROCESSED_TIME_FIELD } from '@/utils/constants';
import { normalizeBackendResponse } from './backend-normalizer';
import { createDeckLayers } from './layer-factory';
import { createSharedAxes } from '@/utils/axes-utils';
import { getMapHoverInfo } from '@/utils/map-hover';
import { formatDensityTime } from '@/utils/stkde';
import { toAnalysisFeatureCollection } from './export-service';
import { estimateStkde } from './stkde-preview';

const track = {
  type: 'FeatureCollection' as const,
  features: Array.from({ length: 61 }, (_, i) => ({
    type: 'Feature' as const,
    geometry: { type: 'Point', coordinates: [-79.38 + i * 0.001, 43.65] },
    properties: { t: 1748779200 + i * 120, user: i % 2 ? 'A' : 'B' },
  })),
};

it('links automatic sampling to bandwidth and previews the selected person only', () => {
  const options = { temporalBandwidthMinutes: 5, nTimeSlices: 0 };
  expect(estimateStkde(track, 't', options)).toMatchObject({ slices: 14, covered: 61, total: 61 });
  expect(estimateStkde(track, 't', { ...options, nTimeSlices: 10 }).covered).toBeLessThan(61);
  expect(estimateStkde(track, 't', {
    ...options, cellSizeMeters: 1, userIdField: 'user', focusId: 'A',
  })).toMatchObject({ covered: 30, total: 30, coarsened: true });
  expect(estimateStkde(track, 't', {
    ...options, timeSliceMethod: 'fixed_duration', sliceDurationHours: 24,
  })).toMatchObject({ covered: 0, slices: 1 });
});

function scene(count?: number) {
  const outputs = [[0, 4, 9], [4, 8], [4, 5]].map((indices, band) => ({
    features: indices.map(i => ({
      geometry: { type: 'Polygon', coordinates: [[[0, 0, i * 10], [1, 0, i * 10], [1, 1, i * 10], [0, 0, i * 10]]] },
      properties: { time_slice_index: i, time_slice_count: count, classification: band + 1,
        _timestamp: i * 100, _processed_height: 10, density: band + 1,
        density_measure: 'point_count', density_unit: 'points/km²/h', cell_size_m: 50 },
    })),
  }));
  const result = normalizeBackendResponse({ outputs }, 'stkde');
  const { layers, datasets, sliceCount } = prepareVisualization(result, { showAxes: false }, true);
  const byId = Object.fromEntries(datasets.map(ds => [ds.id, ds]));
  const render = (progress: number, flat = false) => createDeckLayers(flat ? layers.map(l =>
    ({ ...l, config: { ...l.config, flatSlice: true, extruded: false } })) : layers,
  byId, progress, 'window', sliceCount).map(layer => layer.props.data);
  return { render, layers, result, sliceCount, datasets };
}

it('renders the same sample in all bands including legacy results and the final frame', () => {
  const { render, layers, result, sliceCount } = scene();
  expect(sliceCount).toBe(10);
  expect(layers[1].label).toBe('STKDE · P97.5–P99');
  for (const output of result.outputs) {
    const p = output.features.find(f => f.properties?.time_slice_index === 4)?.properties;
    expect(p?.[PROCESSED_TIME_FIELD]).toBeCloseTo(4 / 9);
    expect(p?.density).toBeDefined();
  }
  expect(render(0.5).map(data => data[0].properties.time_slice_index)).toEqual([4, 4, 4]);
  expect(render(0.5, true)[0][0].polygon[0][0][2]).toBe(0);
  expect(render(0.5)[0][0].polygon[0][0][2]).toBe(40);
  expect(render(1).map(data => data.length)).toEqual([1, 0, 0]);
});

it('keeps trailing empty samples and separates appended analyses', () => {
  const a = scene(12), b = scene(12);
  expect(a.sliceCount).toBe(12);
  expect(a.datasets[0].id).not.toBe(b.datasets[0].id);
  expect(a.render(1).map(data => data.length)).toEqual([0, 0, 0]);
});

it('exports and displays the measured density and pooled band without a confidence claim', () => {
  const { result } = scene(10);
  const object = result.outputs[1].features[0];
  const hover = getMapHoverInfo({ x: 1, y: 1, object });
  expect(hover).toMatchObject({ properties: {
    'Sample time': formatDensityTime(400), Density: '2 points/km²/h', Band: 'STKDE · P97.5–P99',
  } });
  const exported = toAnalysisFeatureCollection(result.outputs[1]).features[0];
  expect(exported.properties).toMatchObject({
    density: 2, density_band: 'STKDE · P97.5–P99', density_unit: 'points/km²/h',
    time_slice_index: 4, time_slice_count: 10, cell_size_m: 50,
  });
  expect(exported.properties).not.toHaveProperty('confidence_level');
});

it('locates a clock tick at the correct height for unequal intervals', () => {
  const edges = [0, 3600000, 14400000];
  const { axes } = createSharedAxes({
    timestamps: edges, bounds: { minLng: -79, maxLng: -78, minLat: 43, maxLat: 44 },
    totalAltitude: 200, sliceEdges: edges,
  }, { timeBreaks: '1h' });
  const ticks = axes.features.filter(f => f.properties?.axis_type === 'z_tick');
  expect(ticks[2].geometry.coordinates[0][2]).toBe(100);
  expect(ticks[4].geometry.coordinates[0][2]).toBeCloseTo(133.333, 2);
});
