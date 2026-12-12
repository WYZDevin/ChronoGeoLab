import { expect, it } from 'vitest';
import { prepareVisualization } from '@/components/deck-adapter';
import { normalizeBackendResponse } from './backend-normalizer';
import { activeCubeTimeline, cubeSlice } from './cube-playback';
import { createDeckLayers } from './layer-factory';

function scene(indices: number[], count?: number, append = false) {
  const cells = indices.map(i => ({
    geometry: { type: 'Polygon', coordinates: [[[0, 0, i * 10], [1, 0, i * 10], [1, 1, i * 10], [0, 0, i * 10]]] },
    properties: {
      time_slice_index: i, time_slice_count: count, time_range: 'range ' + i,
      _processed_height: 10, count: 1, env_value: i === 0 ? 0 : null,
    },
  }));
  const result = normalizeBackendResponse({ outputs: [
    { features: cells },
    { features: [{ geometry: { type: 'LineString', coordinates: [[0, 0, 0], [3, 3, 30]] }, properties: {} }] },
    { features: [{ geometry: cells[0].geometry, properties: { ground_projection: true, count: 3 } }] },
  ] }, 'space-time-cube');
  const { layers, datasets, sliceCount } = prepareVisualization(result, { showAxes: false }, append);
  const byId = Object.fromEntries(datasets.map(ds => [ds.id, ds]));
  const render = (progress: number, mode: 'window' | 'progressive') =>
    createDeckLayers(layers, byId, progress, mode, sliceCount).map(layer => layer.props.data);
  return { layers, datasets, sliceCount, render };
}

it('uses integer slices for the cube and clips the path at the same planes, keeping the ground static', () => {
  const { render, sliceCount } = scene([0, 1, 2]);
  expect(sliceCount).toBe(3);
  const [cells, path, ground] = render(2 / 3, 'window');
  expect(cells.features).toHaveLength(1);
  expect(cells.features[0].properties.time_slice_index).toBe(1);
  expect(path).toMatchObject([{ source: [1, 1, 10], target: [2, 2, 20] }]);
  expect(ground.features).toHaveLength(1);
  expect(render(0, 'window')[0].features[0].properties.time_slice_index).toBe(0);
  expect(render(1, 'window')[0].features).toHaveLength(1);
  expect(render(1, 'window')[1]).toMatchObject([{ source: [2, 2, 20], target: [3, 3, 30] }]);
  expect(render(2 / 3, 'progressive')[0].features).toHaveLength(2);
  expect(render(1, 'progressive')[0].features).toHaveLength(3);
  expect(cubeSlice(0.1 + 0.2, 10)).toBe(2);
});

it('retains empty intervals and separates all appended datasets, including a single-slice run', () => {
  const a = scene([0, 2], 4);
  const b = scene([0], 1, true);
  expect(a.render(0.5, 'window')[0].features).toHaveLength(0);
  expect(a.render(1, 'window')[0].features).toHaveLength(0);
  expect(b.sliceCount).toBe(1);
  expect(activeCubeTimeline(b.layers)).toBeUndefined();
  expect(activeCubeTimeline([...a.layers, ...b.layers])?.count).toBe(4);
  expect(new Set([...a.datasets, ...b.datasets].map(ds => ds.id)).size).toBe(6);
});

it.each(['person_minutes', 'unique_individuals'])('uses %s for both presence layers and preserves zero-fix minutes', (measure) => {
  const makeCell = (ground: boolean) => ({
    geometry: { type: 'Polygon', coordinates: [[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]] },
    properties: {
      count: 0, cube_measure: measure, person_minutes: 3.75, unique_individuals: 2,
      ...(ground ? { ground_projection: true } : { time_slice_index: 0, time_slice_count: 1, _processed_height: 5 }),
    },
  });
  const result = normalizeBackendResponse({ outputs: [false, true].map(ground => ({
    features: [makeCell(ground)],
  })) }, 'space-time-cube');
  for (const output of result.outputs) {
    const props = output.features[0].properties;
    expect(props?._layer_config.visualChannels.colorField.name).toBe(measure);
    expect(props?.count).toBe(0);
    expect(props?.person_minutes).toBe(3.75);
  }
  const { layers } = prepareVisualization(result, { showAxes: false }, false);
  expect(layers.map(layer => layer.config.colorField)).toEqual([measure, measure]);
  const value = measure === 'person_minutes' ? 3.75 : 2;
  expect(layers.map(layer => layer.config.colorDomain)).toEqual([[value, value], [value, value]]);
});

it('keeps unobserved dynamic exposure gray on both layers instead of coloring by point count', () => {
  const result = normalizeBackendResponse({ outputs: [false, true].map(ground => ({
    features: [{
      geometry: { type: 'Polygon', coordinates: [[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]] },
      properties: {
        cube_measure: 'dynamic_exposure', env_field: 'pm25', env_unit: 'µg/m³', env_value: null, count: 10,
        ...(ground ? { ground_projection: true } : { time_slice_index: 0, time_slice_count: 1, _processed_height: 5 }),
      },
    }],
  })) }, 'space-time-cube');
  const { layers } = prepareVisualization(result, { showAxes: false }, false);
  expect(layers.map(layer => layer.config.colorField)).toEqual(['env_value', 'env_value']);
  expect(layers.map(layer => layer.label)).toEqual(['Time-weighted mean · pm25 (µg/m³)', 'Ground mean · pm25 (µg/m³)']);
});
