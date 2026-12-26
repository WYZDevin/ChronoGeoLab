import { describe, expect, it } from 'vitest';
import type { DataSource } from '@/stores/data-slice';
import type { ToolOptionSchema } from '@/interfaces/simple-tool';
import { applyToolPreset, capturePreferences, capturePrismPreset, captureToolPreset } from './analysis-presets';

const schema: ToolOptionSchema[] = [
  { key: 'timeSlices', type: 'number', label: 'Time slices', defaultValue: 10 },
  { key: 'userId', type: 'field', label: 'User ID', defaultValue: '' },
  { key: 'envDataset', type: 'dataset', label: 'Environment' },
  { key: 'indicator', type: 'field', label: 'Indicator', sourceDatasetOptionKey: 'envDataset' },
];

function source(id: string, properties: Record<string, unknown>): DataSource {
  return {
    id, name: id, createdAt: '', featureCount: 1,
    data: { type: 'FeatureCollection', features: [{
      type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties,
    }] },
  };
}

describe('analysis preset settings', () => {
  const original = source('private-trajectory', { recorded: '2025-01-01T10:00:00Z', person: 123 });
  const environment = source('private-environment', { noise: 54 });
  const options = {
    timeSlices: 6, userId: 'person', envDataset: environment.id, indicator: 'noise',
    envDatasetData: environment.data, _anchorA: { lng: 4, lat: 5 },
  };
  const preset = captureToolPreset(schema, options, capturePreferences(schema, options, 'recorded', original, {
    [environment.id]: environment,
  }));

  it('stores parameters and field preferences without storing input objects or dataset IDs', () => {
    expect(preset.options).toEqual({ timeSlices: 6 });
    expect(preset.preferences).toMatchObject({
      time: { name: 'recorded' }, datasets: ['envDataset'],
      fields: { userId: { name: 'person', kind: 'number' }, indicator: { name: 'noise', kind: 'number' } },
    });
    expect(JSON.stringify(preset)).not.toMatch(/private-|FeatureCollection|envDatasetData|_anchorA/);
  });

  it('resolves compatible columns against current sources and unsets incompatible or missing columns', () => {
    const second = source('second', { recorded: 1735725600000, person: 456 });
    const auxiliary = source('new-environment', { noise: 33 });
    expect(applyToolPreset(schema, preset, { envDataset: auxiliary.id }, second, { [auxiliary.id]: auxiliary })).toEqual({
      time: 'recorded', options: { timeSlices: 6, userId: 'person', envDataset: auxiliary.id, indicator: 'noise' },
    });
    const incompatible = source('third', { recorded: 'unknown', person: 'Alice' });
    expect(applyToolPreset(schema, preset, { envDataset: environment.id }, incompatible, {})).toEqual({
      time: '', options: { timeSlices: 6, userId: '', envDataset: null, indicator: '' },
    });
  });

  it('stores only the six reviewable prism parameters', () => {
    const params = {
      speedMode: 'walking', customSpeed: 5, timeSlices: 8, minActivityMinutes: 2,
      speedAdjustment: 'off' as const, speedFactor: 0.7,
    };
    const live = { ...params, roadNetworkData: environment.data, _anchorA: {} };
    expect(capturePrismPreset(live).options).toEqual(params);
  });
});
