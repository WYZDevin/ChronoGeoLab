import { expect, it } from 'vitest';
import type { MapDataset } from '@/interfaces/map-types';
import { PROCESSED_HEIGHT_FIELD, PROCESSED_TIME_FIELD } from '@/utils/constants';
import { buildDescriptorForDataset } from '@/components/deck-adapter';
import mapReducer, { addLayers, setTrajectoryTimeWindow, toggleTrajectoryUser } from '@/stores/map-slice';
import { createDeckLayers } from './layer-factory';

it('filters the rendered 3D path, ground path and stays for the selected run', () => {
  const datasets: Record<string, MapDataset> = {};
  const layers = ['first', 'second'].flatMap(groupId =>
    ['time-geography-trajectory', 'time-geography-trajectory-2d', 'stay-points'].map(type => {
      const id = `${groupId}-${type}`;
      const data: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: ['alice', 'bob'].flatMap(user =>
          [0, 1].map(time => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [0, 0, time] },
            properties: { _user_id: user, [PROCESSED_TIME_FIELD]: time },
          })),
        ),
      };
      datasets[id] = { id, label: type, data, fieldSummary: [] };
      return { ...buildDescriptorForDataset(type, null, id, type, data), trajectoryGroupId: groupId };
    }),
  );
  const initial = mapReducer(undefined, addLayers(layers));
  const toggleAlice = toggleTrajectoryUser({ groupId: 'first', userId: 'alice' });
  const hidden = mapReducer(initial, toggleAlice);
  const renderedUsers = (state: typeof initial, progress = 1) =>
    createDeckLayers(state.layers, datasets, progress).map(layer =>
      [...new Set(layer.props.data.map((feature: GeoJSON.Feature) => feature.properties?._user_id))],
    );

  const both = ['alice', 'bob'];
  expect(renderedUsers(initial)).toEqual(Array(6).fill(both));
  const expected = [['bob'], ['bob'], ['bob'], both, both, both];
  expect(renderedUsers(hidden)).toEqual(expected);
  expect(renderedUsers(hidden, 0.5)).toEqual(expected);
  expect(renderedUsers(mapReducer(hidden, toggleAlice))).toEqual(Array(6).fill(both));
  expect(Object.values(datasets).every(dataset => dataset.data.features.length === 4)).toBe(true);
});

it('clips both paths across midnight and shows overlapping stays within the playback window', () => {
  const midnight = Date.parse('2025-01-16T00:00:00Z');
  const minute = 60_000;
  const datasets: Record<string, MapDataset> = {};
  const groupId = 'time-geography-trajectory';
  const types = [groupId, 'time-geography-trajectory-2d', 'stay-points'];
  const layers = types.map(type => {
    const height = type === 'time-geography-trajectory-2d' ? 0 : 100;
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: (type === 'stay-points' ? [0, 0.5] : [0, 1]).map(progress => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [progress, 0, progress * height] },
        properties: {
          _user_id: 'alice',
          _timestamp: midnight + (progress * 20 - 10) * minute,
          _stay_duration: 600,
          [PROCESSED_TIME_FIELD]: progress,
          [PROCESSED_HEIGHT_FIELD]: progress * height,
        },
      })),
    };
    datasets[type] = { id: type, label: type, data, fieldSummary: [] };
    return { ...buildDescriptorForDataset(type, null, type, type, data), trajectoryGroupId: groupId };
  });
  const initial = mapReducer(undefined, addLayers(layers));
  const active = mapReducer(initial, setTrajectoryTimeWindow({
    groupId,
    startMs: midnight + minute,
    endMs: midnight + 5 * minute,
  }));
  const render = (state: typeof initial, progress = 1, mode: 'progressive' | 'window' = 'progressive') =>
    createDeckLayers(state.layers, datasets, progress, mode, 0, state.trajectoryTimeWindow)
      .map(layer => layer.props.data);

  const [line, ground, stays] = render(active);
  expect(line[0].source[0]).toBeCloseTo(0.55);
  expect(line[0].source[2]).toBeCloseTo(55);
  expect(line[0].target).toEqual([0.75, 0, 75]);
  expect(ground[0].source).toEqual([0.55, 0, 0]);
  expect(ground[0].target).toEqual([0.75, 0, 0]);
  expect(stays).toHaveLength(1);
  expect(stays[0].properties[PROCESSED_HEIGHT_FIELD]).toBeCloseTo(55);
  expect(render(active, 0.5)[0][0].target[0]).toBeCloseTo(0.65);
  expect(render(active, 0.5, 'window')[0][0].source[0]).toBeCloseTo(0.64);
  expect(render(mapReducer(active, toggleTrajectoryUser({ groupId, userId: 'alice' })))).toEqual([[], [], []]);
  const cleared = mapReducer(active, setTrajectoryTimeWindow(null));
  expect(render(cleared)[0][0].source).toEqual([0, 0, 0]);
  expect(render(cleared)[2]).toHaveLength(2);
});
