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
