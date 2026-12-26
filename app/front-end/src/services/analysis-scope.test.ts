import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import { buildAnalysisRequest } from './analysis-request';
import { scopeTrajectory } from './analysis-scope';
import { captureToolPreset } from './analysis-presets';
import { SpaceTimeCubeTool } from '@/tools/space-time-cube-tool';

const data: FeatureCollection = {
  type: 'FeatureCollection',
  features: [0, '01', null, 1, '01', undefined, ' '].map((person, trip) => ({
    type: 'Feature', properties: { person, trip }, geometry: { type: 'Point', coordinates: [1, 2] },
  })),
};

describe('local analysis scope', () => {
  it('keeps the full source by default, including rows missing an ID', () => {
    expect(scopeTrajectory(data, { userIdField: 'person' })).toBe(data);
    expect(scopeTrajectory(data, {})).toBe(data);
  });

  it('handles zero and leading zeros and retains all trips in their original order', () => {
    const select = (focusId: string) => scopeTrajectory(data, { userIdField: 'person', focusId }).features;
    expect(select('0')).toEqual([data.features[0]]);
    expect(select('01')).toEqual([data.features[1], data.features[4]]);
    expect(select('1')).toEqual([data.features[3]]);
    expect(data.features).toHaveLength(7);
    for (const id of ['', ' ', 'missing']) expect(() => select(id)).toThrow();
    expect(() => scopeTrajectory(data, { focusId: '1' })).toThrow();
  });

  it.each(['time-geography', 'stkde', 'space-time-cube'])('filters only the main input for %s', toolId => {
    const grid: FeatureCollection = { type: 'FeatureCollection', features: [data.features[2]] };
    const options = { focusId: '01', userIdField: 'person', trackIdField: 'trip',
      cubeMeasure: 'dynamic_exposure', envDataset: 'grid', envField: 'level' };
    const request = buildAnalysisRequest({ data, options, dataSourceId: 'gps', toolId }, {
      sideLength: 1, heightScale: 1, selectedAnchors: [null, null],
      dataSourcesById: { grid: { id: 'grid', data: grid, name: 'Grid', createdAt: '', featureCount: 1 } },
    });
    expect(request.data.features).toHaveLength(2);
    expect(request.options).not.toHaveProperty('focusId');
    expect(options.focusId).toBe('01');
    if (toolId === 'space-time-cube') {
      expect(request.options.envDatasetData).toBe(grid);
      expect(request.options.trackIdField).toBe('trip');
    }
  });

  it('does not serialize an individual ID into a reusable preset', () => {
    const preset = captureToolPreset(new SpaceTimeCubeTool().getOptionSchema(),
      { userIdField: 'person', focusId: 'Alice' }, { fields: { userIdField: { name: 'person' } }, datasets: [] });
    expect(JSON.stringify(preset)).not.toContain('Alice');
    expect(preset.preferences.fields.userIdField.name).toBe('person');
  });
});
