import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/tools';
import store from '@/stores/store';
import { addDataSource, removeDataSource, type DataSource } from '@/stores/data-slice';
import { clearAll, setViewState, updateLayer } from '@/stores/map-slice';
import { setBackendStatus, setBackendTools } from '@/stores/settings-slice';
import { addResearchAreaSource, clearResearchArea, setResearchAreaEnabled } from '@/stores/research-area-slice';
import { backendApiService } from '../backend-api-service';
import * as cache from '../large-file-cache';
import { bindContext, checkContext, CommandDispatcher, listTools } from './dispatcher';
import { describeDataset, makeRequest, preset, readReply, TRAJECTORY, validateAction } from './contracts';

const source: DataSource = {
  id: 'secret-source-id', name: 'Private file', createdAt: '2025-01-01', featureCount: 2,
  data: {
    type: 'FeatureCollection',
    features: [0, 1].map(i => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [-79.39111, 43.1 + i * 0.01] },
      properties: { timestamp: 1750011234000 + i * 60000, user_id: 'Alice', stay_label: 'Library', private_note: 'raw' },
    })),
  },
};
const tools = [{ id: TRAJECTORY, name: 'Trajectory', executionPolicy: 'hybrid', version: 'v1' }];
const reply = {
  success: true, toolId: TRAJECTORY,
  outputs: [source.data], runMeta: { warnings: ['Sample warning'], toolVersion: 'v1' },
};
const getContext = () => bindContext(store.getState(), store.getState().data.dataSources[source.id]);
const signal = () => new AbortController().signal;

beforeEach(() => {
  store.dispatch(setBackendStatus(true));
  store.dispatch(setBackendTools(tools));
  store.dispatch(addDataSource(source));
});
afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(removeDataSource(source.id));
  store.dispatch(removeDataSource('other'));
  store.dispatch(clearAll());
  store.dispatch(clearResearchArea());
  cache.deleteLargeFile(source.id);
});

describe('Assistant permissions and bindings', () => {
  it('describes aliases without rows, names, raw coordinates, private columns or IDs', () => {
    const fields = describeDataset(source);
    const req = makeRequest('画轨迹', fields, preset(fields, true));
    expect(req.datasets[0]?.fields.map(f => f.role)).toEqual(['other', 'stay_label', 'time', 'trajectory_id']);
    expect(JSON.stringify(req)).not.toMatch(/Alice|Library|secret-source|Private file|private_note|1750011234|79\.39111|timestamp|user_id/);
    expect(() => makeRequest(' ', fields, null)).toThrow();
    expect(() => makeRequest('x'.repeat(2001), fields, null)).toThrow();
  });

  it('distinguishes equal names and respects the execution resolver and capability version', () => {
    store.dispatch(addDataSource({ ...source, id: 'other' }));
    const commands = new CommandDispatcher(store);
    expect(commands.listDatasets().map(ds => ds.id)).toEqual([source.id, 'other']);
    expect(commands.listTools().map(t => t.id)).toEqual([TRAJECTORY]);
    const ctx = getContext();
    store.dispatch(setBackendTools([{ ...tools[0], version: 'v2' }]));
    expect(() => checkContext(store.getState(), ctx)).toThrow();
    store.dispatch(setBackendTools([{ ...tools[0], executionPolicy: 'frontend_only' }]));
    expect(listTools(store.getState())).toEqual([]);
    store.dispatch(setBackendTools([]));
    expect(listTools(store.getState())).toEqual([]);
    store.dispatch(setBackendTools(tools));
    store.dispatch(setBackendStatus(false));
    expect(() => getContext()).toThrow(/unavailable/);
  });

  it('requires a local choice for missing or ambiguous time, and blocks forged references', () => {
    const fields = describeDataset({ ...source, fieldNames: ['start_time', 'end_time', 'id'] });
    const action = preset(fields, true);
    expect(action.attributes.time).toBe('');
    expect(() => validateAction(action, fields)).toThrow(/timestamp/);
    action.attributes.time = 'f1';
    const envelope = { version: 1, requestId: 'abc', kind: 'plan', action };
    expect(() => readReply(envelope, 'other', fields)).toThrow();
    for (const edit of [{ _anchorA: {} }, { main: 'x' }, { minStayMinutes: Infinity }, { timeWindow: 0 },
      { userIdField: 'f1' }, { stayField: 'f99' }]) {
      const bad = { ...action, options: { ...action.options, ...edit } };
      expect(() => readReply({ ...envelope, action: bad }, 'abc', fields)).toThrow();
    }
    for (const edit of [{ toolId: 'stkde' }, { name: 'undo_last' }, { datasetRef: 'd2' }]) {
      expect(() => validateAction({ ...action, ...edit }, fields)).toThrow();
    }
  });

  it('rejects removed or replaced sources and a changed research area before execution', async () => {
    const spy = vi.spyOn(backendApiService, 'executeTool');
    const ctx = getContext();
    const command = new CommandDispatcher(store);
    const run = () => command.run(preset(ctx.fields, false), ctx, signal());
    store.dispatch(removeDataSource(source.id));
    await expect(run()).rejects.toThrow(/changed/);
    store.dispatch(addDataSource({ ...source }));
    await expect(run()).rejects.toThrow(/changed/);
    const next = getContext();
    store.dispatch(addResearchAreaSource({ id: 'area', name: 'Area', geojson: source.data }));
    store.dispatch(setResearchAreaEnabled(true));
    await expect(command.run(preset(next.fields, false), next, signal())).rejects.toThrow(/changed/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('Confirmed command lifecycle', () => {
  it('rehydrates only for execution, passes the selected area and converts hours exactly once', async () => {
    store.dispatch(addResearchAreaSource({ id: 'area', name: 'Area', geojson: source.data }));
    store.dispatch(setResearchAreaEnabled(true));
    store.dispatch(addDataSource({ ...source, data: { type: 'FeatureCollection', features: [] },
      fieldNames: ['timestamp', 'user_id', 'stay_label'] }));
    const load = vi.spyOn(cache, 'ensureLargeFile').mockResolvedValueOnce(undefined).mockResolvedValueOnce(source.data);
    const api = vi.spyOn(backendApiService, 'executeTool').mockResolvedValue(reply);
    const ctx = getContext();
    const action = preset(ctx.fields, true);
    action.options.showAxes = false;
    const commands = new CommandDispatcher(store);
    expect(load).not.toHaveBeenCalled();
    await expect(commands.run(action, ctx, signal())).rejects.toThrow(/uploading/);
    expect(api).not.toHaveBeenCalled();
    const result = await commands.run(action, ctx, signal());
    expect(result.summary).toMatchObject({ points: 2, stays: 0, warnings: ['Sample warning'] });
    expect(api).toHaveBeenCalledWith(TRAJECTORY, source.data, expect.objectContaining({
      timeWindow: 900000, userIdField: 'user_id', stayField: 'stay_label',
    }), { time: 'timestamp' }, [source.id], ctx.area, expect.any(AbortSignal));
    expect(action.options.timeWindow).toBe(0.25);
    store.dispatch(setViewState({ zoom: 8 }));
    commands.undoLast();
    expect(store.getState().map.viewState.zoom).toBe(8);
    expect(store.getState().map.layers).toHaveLength(0);
    expect(() => commands.undoLast()).toThrow();
  });

  it('deduplicates requests, and ignores late successes on cancellation or replacement', async () => {
    const ctx = getContext();
    const command = new CommandDispatcher(store);
    const api = vi.spyOn(backendApiService, 'executeTool').mockResolvedValue(reply);
    const controller = new AbortController();
    const action = preset(ctx.fields, false);
    const first = command.run(action, ctx, controller.signal);
    const duplicate = command.run(action, ctx, signal());
    controller.abort();
    await expect(first).rejects.toThrow();
    await expect(duplicate).rejects.toThrow(/already running/);
    expect(api).toHaveBeenCalledTimes(1);
    const late = command.run(action, ctx, signal());
    store.dispatch(removeDataSource(source.id));
    await expect(late).rejects.toThrow(/changed/);
    expect(store.getState().map.layers).toHaveLength(0);
  });

  it('preserves the last success on failure, and refuses to roll back a manual layer edit', async () => {
    const command = new CommandDispatcher(store);
    const ctx = getContext();
    const action = preset(ctx.fields, false);
    action.options.showAxes = false;
    const api = vi.spyOn(backendApiService, 'executeTool').mockResolvedValueOnce(reply)
      .mockResolvedValueOnce({ success: false, error: 'Failed request' });
    await command.run(action, ctx, signal());
    const map = store.getState().map;
    await expect(command.run(action, ctx, signal())).rejects.toThrow(/Failed request/);
    expect(store.getState().map).toBe(map);
    expect(command.getAnalysisSummary()?.stays).toBeNull();
    store.dispatch(updateLayer({ id: map.layers[0].id, changes: { opacity: 0.1 } }));
    expect(() => command.undoLast()).toThrow(/edited/);
    await expect(command.run(action, ctx, signal())).rejects.toThrow(/edited/);
    expect(api).toHaveBeenCalledTimes(2);
    expect(store.getState().map.layers[0].opacity).toBe(0.1);
  });
});
