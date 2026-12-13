import { prepareVisualization } from '@/components/deck-adapter';
import type { DataSource } from '@/stores/data-slice';
import type { MapState } from '@/interfaces/map-types';
import { replaceMapGroup, setViewState, type MapGroup } from '@/stores/map-slice';
import { selectActiveResearchArea } from '@/stores/research-area-slice';
import type store from '@/stores/store';
import type { RootState } from '@/stores/store';
import { ToolUtils } from '@/tools/tool-utils';
import { toolRegistry } from '@/utils/tool-registry';
import { createAnalysisEngine, type AnalysisResult } from '../analysis-engine';
import { buildAnalysisRequest } from '../analysis-request';
import { resolveToolCapabilities } from '../execution-resolver';
import { ensureLargeFile } from '../large-file-cache';
import { ASSISTANT_TOOLS, describeDataset, describeTool, PRISM, TRAJECTORY, validateAction, type Column, type DataAction } from './contracts';

type Store = Pick<typeof store, 'dispatch' | 'getState'>;

export function listTools(state: Pick<RootState, 'settings'>) {
  const { backendAvailable, backendTools } = state.settings;
  return ASSISTANT_TOOLS.flatMap(id => {
    const tool = toolRegistry.getTool(id);
    const caps = resolveToolCapabilities(id, backendAvailable, backendTools);
    const backend = backendTools.find(item => item.id === id);
    return backend && (tool || id === PRISM) && caps.canRunBackend && !caps.isDisabled
      ? [{ id, name: tool?.name ?? backend.name, tool, version: backend.version }] : [];
  });
}

/** Hold local object identities, never look up a dataset by its display name. */
export function canUseDataset(source: DataSource | undefined, fields: Column[]): source is DataSource {
  const first = source?.data.features[0];
  return !!source?.featureCount && fields.length >= 1 && fields.length <= 128 && (!first || first.geometry?.type === 'Point');
}

export function bindContext(state: RootState, source?: DataSource) {
  const tools = listTools(state);
  if (!tools.length) throw new Error('The analysis backend is unavailable. Check the connection.');
  const fields = source ? describeDataset(source) : [];
  if (canUseDataset(source, fields)) return { source, fields, tools, area: selectActiveResearchArea(state) };
  const prismTools = tools.filter(tool => tool.id === PRISM);
  if (!prismTools.length) {
    throw new Error('Choose a non-empty point dataset with 1–128 columns.');
  }
  return { source: undefined, fields: [], tools: prismTools, area: selectActiveResearchArea(state) };
}
export interface LocalBindings { environment?: DataSource; indicator?: string; singlePerson?: boolean; focusId?: string }
export type Context = ReturnType<typeof bindContext> & LocalBindings;

export function checkContext(state: RootState, ctx: Context) {
  const tools = listTools(state);
  const changed = ctx.tools.some(binding => !tools.some(
    current => current.id === binding.id && current.tool === binding.tool && current.version === binding.version,
  ));
  if ((ctx.environment && state.data.dataSources[ctx.environment.id] !== ctx.environment) ||
      (ctx.source && state.data.dataSources[ctx.source.id] !== ctx.source) || selectActiveResearchArea(state) !== ctx.area ||
    changed) {
    throw new Error('The data, research area or available tools changed. Prepare a new plan.');
  }
}

export function getAnalysisSummary(result: AnalysisResult, stays: boolean) {
  const features = (kind: string) => result.outputs.find(
    fc => fc.features[0]?.properties?._dataset_type === kind,
  )?.features ?? [];
  const trajectory = features('time-geography-trajectory');
  const trackIds = new Set<unknown>();
  for (const point of trajectory) trackIds.add(point.properties?._user_id ?? '');
  const gridCells = result.toolId === 'stkde' ? result.outputs.reduce((count, output) => {
    const type = output.features[0]?.properties?._dataset_type;
    return typeof type === 'string' && type.startsWith('stkde-density-') ? count + output.features.length : count;
  }, 0) : result.toolId === 'space-time-cube' ? features('space-time-cube-0').length : null;
  return {
    points: trajectory.length,
    tracks: trackIds.size,
    stays: stays ? features('stay-points').length : null,
    gridCells,
    qualityIndex: result.runMeta?.trajectoryQuality?.total.qualityIndex,
    exposure: result.runMeta?.dynamicExposure,
    warnings: result.runMeta?.warnings ?? [],
    version: result.runMeta?.toolVersion,
    elapsed: result.metadata.executionTime,
  };
}

function bindOptions(action: DataAction, name: (ref: string) => string) {
  const userIdField = name(action.options.userIdField);
  if (action.toolId === TRAJECTORY) {
    return { ...action.options, userIdField, stayField: name(action.options.stayField) };
  }
  const { timeSlices, ...options } = action.options;
  return action.toolId === 'stkde'
    ? { ...options, userIdField, nTimeSlices: timeSlices }
    : { ...options, userIdField, timeSlices };
}

export interface Receipt {
  action: DataAction;
  focusId?: string;
  runId: string;
  summary: ReturnType<typeof getAnalysisSummary>;
}

interface Applied {
  receipt: Receipt;
  group: MapGroup;
  view?: MapState['viewState'];
  context: Context;
}

function assertUnchanged(map: MapState, applied?: Applied) {
  if (!applied) return;
  const { datasets, layers } = applied.group;
  if (datasets.some(ds => map.datasets[ds.id] !== ds) ||
      layers.some(layer => !map.layers.includes(layer)) ||
      map.layers.some(l => datasets.some(d => d.id === l.datasetId) && !layers.includes(l))) {
    throw new Error('This result was edited or removed. Start a new analysis to preserve your changes.');
  }
}

type Display = Pick<MapState, 'viewState' | 'animation' | 'trajectoryTimeWindow'>;
function display(map: MapState): Display {
  return { viewState: map.viewState, animation: map.animation, trajectoryTimeWindow: map.trajectoryTimeWindow };
}

/** Per-panel controller. Keep only references to the current group and one undo step. */
export class CommandDispatcher {
  private active?: Applied;
  private undo?: { previous?: Applied; before: Display; after: Display };
  private pending?: AbortSignal;

  constructor(private readonly store: Store) {}

  listDatasets() {
    return Object.values(this.store.getState().data.dataSources).map(({ id, name, featureCount }) =>
      ({ id, name, featureCount }));
  }

  listTools() {
    return listTools(this.store.getState()).map(({ id, name }) => ({ id, name }));
  }

  describeTool = describeTool;
  describeDataset = describeDataset;

  previousAction() {
    if (!this.active) return null;
    const state = this.store.getState();
    checkContext(state, this.active.context);
    assertUnchanged(state.map, this.active);
    return this.active.receipt.action;
  }

  getAnalysisSummary() {
    return this.active?.receipt.summary;
  }

  reset() {
    this.active = this.undo = undefined;
    this.pending = undefined;
  }

  async run(action: DataAction, ctx: Context, signal: AbortSignal): Promise<Receipt> {
    if (this.pending && !this.pending.aborted) throw new Error('An analysis is already running.');
    this.pending = signal;
    const check = () => {
      signal.throwIfAborted();
      if (this.pending !== signal) throw new Error('This request was superseded.');
      const state = this.store.getState();
      checkContext(state, ctx);
      if (this.active) checkContext(state, this.active.context);
      assertUnchanged(state.map, this.active);
      return state;
    };

    try {
      check();
      const valid = validateAction(action, ctx.fields);
      const source = ctx.source;
      if (valid.toolId === PRISM || !source) throw new Error('Choose a point dataset for this analysis.');
      if (!ctx.tools.some(tool => tool.id === valid.toolId)) throw new Error('The selected analysis tool is unavailable.');
      const name = (ref: string) => ctx.fields.find(f => f.ref === ref)?.name ?? '';
      const data = source.data.features.length ? source.data : await ensureLargeFile(source.id);
      if (!data?.features.length || data.features[0].geometry?.type !== 'Point') {
        throw new Error('No points were found. Try uploading the file again.');
      }
      const { metadata, map, data: dataState } = check();
      const options: Record<string, unknown> = bindOptions(valid, name);
      if (ctx.focusId !== undefined) options.focusId = ctx.focusId;
      if (valid.toolId === 'space-time-cube' && valid.options.cubeMeasure && valid.options.cubeMeasure !== 'point_count') {
        if (!options.userIdField && !ctx.singlePerson) throw new Error('Group by person or confirm a single person.');
        if (ctx.singlePerson) options.singlePerson = true;
        if (valid.options.cubeMeasure === 'dynamic_exposure') {
          if (!ctx.environment || !ctx.indicator || ctx.environment === source ||
              !describeDataset(ctx.environment).some(f => f.name === ctx.indicator && !['hour','timestamp'].includes(f.name))) {
            throw new Error('Choose an environmental dataset and indicator.');
          }
          options.envDataset = ctx.environment.id;
          options.envField = ctx.indicator;
        }
      }
      const request = buildAnalysisRequest({
        data, options, dataSourceId: source.id, attributes: { time: name(valid.attributes.time) },
        toolId: valid.toolId, researchArea: ctx.area ?? undefined, mode: 'backend', signal,
      }, { ...metadata, selectedAnchors: map.selectedAnchors, dataSourcesById: dataState.dataSources });
      const result = await createAnalysisEngine().execute(request);
      check();
      if (!result.success || result.toolId !== valid.toolId) {
        throw new Error(result.error || 'Analysis failed.');
      }
      const summary = getAnalysisSummary(result, valid.toolId === TRAJECTORY && valid.options.visualizeStay);
      if (!(summary.gridCells ?? summary.points)) throw new Error('The result is empty. Check the input and research area.');
      const runId = ToolUtils.generateId('assistant');
      const { datasets, layers, sliceCount, view } = prepareVisualization(result, options, true, runId);
      const state = check().map;
      if (!layers.length || datasets.some(d => state.datasets[d.id])) throw new Error('Cannot safely add this result.');
      const previous = this.active;
      const removeIds = previous?.group.datasets.map(ds => ds.id) ?? [];
      const before = display(state);
      this.store.dispatch(replaceMapGroup({
        datasets, layers, removeIds, view,
        animation: { ...state.animation, isPlaying: false, currentProgress: 1, sliceCount },
        timeWindow: state.trajectoryTimeWindow && removeIds.includes(state.trajectoryTimeWindow.groupId)
          ? null : state.trajectoryTimeWindow,
      }));
      const after = this.store.getState().map;
      const receipt = { action: valid, runId, summary, focusId: ctx.focusId };
      const applied = { receipt, group: { datasets, layers }, view, context: ctx };
      assertUnchanged(after, applied);
      this.active = applied;
      this.undo = { previous, before, after: display(after) };
      return receipt;
    } finally {
      if (this.pending === signal) this.pending = undefined;
    }
  }

  locateLast() {
    if (!this.active?.view) throw new Error('This result has no map extent.');
    assertUnchanged(this.store.getState().map, this.active);
    this.store.dispatch(setViewState(this.active.view));
  }

  undoLast(): Receipt | undefined {
    if (!this.active || !this.undo || this.pending) throw new Error('There is no change to undo.');
    const { previous, before, after } = this.undo;
    const map = this.store.getState().map;
    assertUnchanged(map, this.active);
    const group = previous?.group ?? { layers: [], datasets: [] };
    if (group.datasets.some(d => map.datasets[d.id])) throw new Error('The previous layer IDs are in use.');
    const removeIds = this.active.group.datasets.map(ds => ds.id);
    const window = map.trajectoryTimeWindow;
    this.store.dispatch(replaceMapGroup({
      ...group, removeIds,
      // Preserve subsequent manual navigation and playback changes.
      view: map.viewState === after.viewState ? before.viewState : undefined,
      animation: map.animation === after.animation ? before.animation : undefined,
      timeWindow: window === after.trajectoryTimeWindow ? before.trajectoryTimeWindow
        : window && removeIds.includes(window.groupId) ? null : window,
    }));
    this.active = previous;
    this.undo = undefined;
    return previous?.receipt;
  }
}
