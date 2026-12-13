import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import {
  DEFAULT_PRISM_VIEW,
  updatePrismView,
  selectPrismResult,
  setAnchorA,
  setAnchorB,
  swapAnchors,
  clearExplorerAnchor,
  pickNewAnchors,
  setComputing,
  setReady,
  setOwnedIds,
  setPrismPreset,
  closeExplorer,
} from '@/stores/prism-explorer-slice';
import type { PrismParams } from '@/stores/prism-explorer-slice';
import {
  addDatasets,
  addLayers,
  removeDataset,
  removeLayers,
  setAnimationPlaying,
  setViewState,
} from '@/stores/map-slice';
import { selectActiveResearchArea } from '@/stores/research-area-slice';
import { backendApiService } from '@/services/backend-api-service';
import { normalizeBackendResponse } from '@/services/backend-normalizer';
import type { MapDataset, PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';
import { Diamond, X, ArrowLeftRight, Crosshair, Hammer, ServerOff } from 'lucide-react';
import { Button } from './ui/button';
import { IconButton } from './ui/icon-button';
import { useResolvedCapabilities } from '@/services/execution-resolver';
import { BackendProgress } from './custom-components/backend-progress';
import { PrismAnchorRow } from './prism-anchor-row';
import { PrismModelParams, PrismResultControls, type RoadFile } from './prism-model-controls';
import { PRISM_MODEL, PRISM_TOOL_ID } from '@/interfaces/prism';
import { prismFrame } from '@/services/prism-geometry';
import { makePrismResult, prismCamera, prismMapGroup } from '@/services/prism-result';
import { PresetControls } from './analysis-presets/preset-controls';
import { capturePrismPreset, prismPresetParams, type AnalysisPreset } from '@/services/analysis-presets';

/** Identity of a buildable prism — anchors + params. Used to detect when the
 *  on-screen result has gone stale relative to the current configuration. */
const prismBuildKey = (a: SelectedAnchor, b: SelectedAnchor, params: PrismParams): string =>
  JSON.stringify([a, b, params]);

export function PrismExplorerPanel({ onSettings }: { onSettings: () => void }) {
  const { canRunBackend } = useResolvedCapabilities('space-time-prism');
  const dispatch = useAppDispatch();
  const { mode, anchorA, anchorB, params, ownedDatasetIds, ownedLayerIds, presetId } = useAppSelector(
    s => s.prismExplorer,
  );
  const mapDatasets = useAppSelector(s => s.map.datasets);
  const activeResearchArea = useAppSelector(selectActiveResearchArea);
  const computeIdRef = useRef(0);
  const result = useAppSelector(selectPrismResult);
  const [editing, setEditing] = useState(false);
  const [presetError, setPresetError] = useState('');
  const [parameterRevision, setParameterRevision] = useState(0);
  const parametersForm = useRef<HTMLFormElement>(null);
  const [roads, setRoads] = useState<RoadFile | null>(null);
  const builtArea = useRef(activeResearchArea);
  const budget = anchorA?.timestamp && anchorB?.timestamp ? Math.abs(anchorB.timestamp - anchorA.timestamp) / 1000 : 0;
  const [computeError, setComputeError] = useState<string | null>(null);
  // Key of the anchors/params last built, so we can tell when the on-screen
  // prism is stale. null = nothing built yet (button reads "Start Building").
  const [builtKey, setBuiltKey] = useState<string | null>(null);

  const removePrismResult = useCallback(() => {
    ownedDatasetIds.forEach(dsId => dispatch(removeDataset(dsId)));
    if (ownedLayerIds.length) dispatch(removeLayers(ownedLayerIds));
    dispatch(setOwnedIds({ datasetIds: [], layerIds: [] }));
  }, [dispatch, ownedDatasetIds, ownedLayerIds]);

  // -----------------------------------------------------------------------
  // Compute prism & push results to map store
  // -----------------------------------------------------------------------
  const computePrism = useCallback(async () => {
    if (!anchorA || !anchorB || !canRunBackend || mode === 'computing') return;

    const id = ++computeIdRef.current;
    setComputeError(null);
    dispatch(setComputing());

    removePrismResult();

    try {
      const [a, b] = anchorA.timestamp <= anchorB.timestamp ? [anchorA, anchorB] : [anchorB, anchorA];
      if (!budget) throw new Error('Choose two different anchor times.');
      if (!Number.isInteger(params.timeSlices) || params.timeSlices < 2 || params.timeSlices > 30) {
        throw new Error('Choose a whole number of time slices between 2 and 30.');
      }
      if (a !== anchorA) dispatch(swapAnchors());
      const calibrate = params.speedMode !== 'custom' && params.speedAdjustment === 'auto';
      const features = calibrate ? calibrationPoints(a, b, mapDatasets) : [];
      const raw = await backendApiService.executeTool(
        'space-time-prism', { type: 'FeatureCollection', features }, {
          _anchorA: a, _anchorB: b, prismMode: PRISM_MODEL,
          speedMode: params.speedMode, customSpeed: params.customSpeed,
          minActivityMinutes: params.minActivityMinutes, timeSlices: params.timeSlices,
          ...(params.speedMode !== 'custom' ? {
            speedAdjustment: params.speedAdjustment, speedFactor: params.speedFactor,
          } : {}),
          ...(roads ? { roadNetworkData: roads.data } : {}),
        }, { time: '_timestamp' }, undefined, activeResearchArea ?? undefined,
      );
      if (id !== computeIdRef.current) return;
      if (!raw?.success) throw new Error(raw?.error ?? 'Prism computation failed.');
      const outputs = normalizeBackendResponse(raw, 'space-time-prism').outputs;
      const model = makePrismResult(outputs, params, raw.runMeta?.warnings ?? []);
      model.settings.roadSource = roads?.name ?? 'OpenStreetMap';
      const group = prismMapGroup(model, 'prism-explorer-model-' + id);
      dispatch(addDatasets(group.datasets));
      dispatch(addLayers(group.layers));
      dispatch(setOwnedIds({ datasetIds: group.datasets.map(d => d.id), layerIds: group.layers.map(l => l.id) }));
      dispatch(setAnimationPlaying(false));
      const { span } = prismFrame(model);
      const [start, end] = model.anchors;
      // A short interval on a day-long trajectory can otherwise look like a dot.
      const focus = end.alt > 2 * span || end.alt - start.alt < .25 * span;
      const initialView = { ...DEFAULT_PRISM_VIEW, focus };
      dispatch(updatePrismView(initialView));
      dispatch(setViewState(prismCamera(model, initialView)));
      setEditing(false);
      setBuiltKey(prismBuildKey(a, b, params));
      builtArea.current = activeResearchArea;
      dispatch(setReady());
    } catch (err) {
      if (id === computeIdRef.current) {
        console.error('Prism explorer compute error:', err);
        setBuiltKey(null);
        setComputeError(err instanceof Error ? err.message : 'Computation failed');
        dispatch(setReady());
      }
    }
  }, [anchorA, anchorB, params, dispatch, mapDatasets, activeResearchArea, removePrismResult, roads, budget, canRunBackend, mode]);

  // -----------------------------------------------------------------------
  // Manual build only — the prism never auto-runs. Each compute hits the
  // backend, so it runs solely when the user clicks "Start Building". We just
  // track whether the current anchors/params have diverged from the last
  // build so the button can prompt a rebuild.
  // -----------------------------------------------------------------------
  const buildKey = anchorA && anchorB ? prismBuildKey(anchorA, anchorB, params) : null;
  const isStale = buildKey !== null && builtKey !== null && (buildKey !== builtKey || builtArea.current !== activeResearchArea);

  useEffect(() => {
    return () => {
      // Ignore an in-flight result if the explorer unmounts.
      computeIdRef.current += 1;
    };
  }, []);

  const resetPrismResult = () => {
    computeIdRef.current += 1;
    removePrismResult();
    setBuiltKey(null);
    setComputeError(null);
  };

  const handleClear = (slot: PrismAnchorSlot) => {
    resetPrismResult();
    dispatch(clearExplorerAnchor(slot));
  };

  const handleClose = () => {
    resetPrismResult();
    dispatch(closeExplorer());
  };

  function applyPreset(preset: AnalysisPreset) {
    try {
      dispatch(setPrismPreset({ id: preset.id, params: prismPresetParams(preset) }));
      setEditing(true);
      setComputeError(null);
      setPresetError('');
      setParameterRevision(revision => revision + 1);
    } catch {
      setPresetError('This prism preset uses settings the current tool cannot read.');
    }
  }

  if (mode === 'idle') return null;

  // -----------------------------------------------------------------------
  // Render
  // -----------------------------------------------------------------------
  const isSelecting = mode === 'selectingA' || mode === 'selectingB';
  const hasAnchors = !!anchorA && !!anchorB;
  const showParameters = !result || editing || isStale;

  return (
    <aside aria-label="Prism Explorer" className="flex h-full flex-col">
      <div className="panel-heading justify-between py-2">
        <h2 className="flex min-w-0 items-center gap-2">
          <Diamond className="size-5 shrink-0 text-primary" /> Space-Time Prism Explorer
        </h2>
        <IconButton title="Close explorer" onClick={handleClose}><X /></IconButton>
      </div>
      <div className="panel-body space-y-4 p-4">
        <p className="text-label text-muted-foreground">Network + Hull snaps each anchor to a road and builds a 3D hull from the reachable road slices.</p>
        <PresetControls toolId={PRISM_TOOL_ID} selectedId={presetId} disabled={mode === 'computing'} onApply={applyPreset}
          onSaved={saved => dispatch(setPrismPreset({ id: saved.id, params }))}
          getSettings={() => {
            if (parametersForm.current && !parametersForm.current.reportValidity()) {
              throw new Error('Correct the highlighted values before saving the preset.');
            }
            return capturePrismPreset(params);
          }} />
        {presetError && <p role="alert" className="text-xs text-destructive">{presetError}</p>}
        <hr />
        {/* Anchor status */}
        <div className="space-y-2">
          <div className="text-sm font-semibold text-foreground">
            Anchor Points
          </div>

          <PrismAnchorRow
            slot="A"
            anchor={anchorA}
            active={mode === 'selectingA'}
            onClear={() => handleClear('A')}
          />
          <PrismAnchorRow
            slot="B"
            anchor={anchorB}
            active={mode === 'selectingB'}
            onClear={() => handleClear('B')}
          />

          {[anchorA, anchorB].map((anchor, i) => anchor && (!anchor.timestamp || anchor.manualTime) && (
            <label key={i} className="block text-xs text-gray-600 dark:text-gray-300">
              Anchor {i ? 'B' : 'A'} local time
              <input type="datetime-local" step={1} disabled={mode === 'computing'}
                className="field mt-1 w-full"
                value={anchor.timestamp ? new Date(anchor.timestamp - new Date(anchor.timestamp).getTimezoneOffset() * 60000).toISOString().slice(0,19) : ''}
                onChange={e => {
                  resetPrismResult();
                  const timestamp = Date.parse(e.target.value) || 0;
                  dispatch((i ? setAnchorB : setAnchorA)({ ...anchor, timestamp, manualTime: true }));
                }} />
            </label>
          ))}
          {anchorA && anchorB && budget > 0 && anchorA.timestamp > anchorB.timestamp && (
            <p className="text-xs text-gray-500">The earlier anchor will be labeled A when built.</p>
          )}
          {isSelecting && (
            <div className="flex items-center gap-2 text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 rounded-lg px-3 py-2">
              <Crosshair className="size-4 shrink-0" />
              <span>
                Click a point on the map to set <strong>Anchor {mode === 'selectingA' ? 'A' : 'B'}</strong>
              </span>
            </div>
          )}

          {hasAnchors && (
            <div className="flex gap-2">
              <button
                disabled={mode === 'computing'}
                onClick={() => { resetPrismResult(); dispatch(swapAnchors()); }}
                className="flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label text-body hover:bg-muted"
              >
                <ArrowLeftRight className="w-3 h-3" /> Swap
              </button>
              <button
                onClick={() => {
                  resetPrismResult();
                  dispatch(pickNewAnchors());
                }}
                className="flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label text-body hover:bg-muted"
              >
                <Crosshair className="w-3 h-3" /> New pair
              </button>
            </div>
          )}
        </div>

        {/* Divider */}
        {hasAnchors && <hr className="border-gray-200 dark:border-gray-700" />}

        {result && !isStale && (
          <button type="button" className="min-h-8 text-label font-medium text-primary-hover hover:underline"
            aria-expanded={editing} onClick={() => setEditing(!editing)}>
            {editing ? 'Hide parameters' : 'Edit parameters'}
          </button>
        )}
        {showParameters && (
          <form id="prism-parameters" ref={parametersForm} className="space-y-3" onSubmit={event => {
            event.preventDefault();
            void computePrism();
          }}>
            <div className="text-sm font-semibold text-foreground">
              Parameters
            </div>

            <fieldset disabled={mode === 'computing'}>
              <PrismModelParams key={parameterRevision} params={params} budget={budget} roads={roads}
                onRoads={file => { resetPrismResult(); setRoads(file); }} />
            </fieldset>
          </form>
        )}

        {result && <PrismResultControls result={result} />}
      </div>

      {hasAnchors && showParameters && (
        <div className="panel-actions max-h-[40%] flex-col items-stretch overflow-auto">
          {mode === 'computing' ? (
            <BackendProgress label="Computing space-time prism…" />
          ) : (
            <>
              {computeError && (
                <div role="alert" className="rounded-md bg-danger-surface p-3 text-xs break-words text-destructive">{computeError}</div>
              )}
              {!canRunBackend ? (
                <div role="status" className="flex items-center gap-2 rounded-md bg-warning-surface px-2 text-xs text-warning">
                  <ServerOff className="size-4" /> Server unavailable
                  <Button variant="link" size="sm" className="ml-auto text-xs" onClick={onSettings}>Check connection</Button>
                </div>
              ) : isStale && (
                <p className="text-xs text-warning">Anchors or parameters changed. Rebuild to update the prism.</p>
              )}
              {(!anchorA.timestamp || !anchorB.timestamp) && (
                <p className="text-xs text-muted-foreground">Set a local time for each anchor to continue.</p>
              )}
              <Button type="submit" form="prism-parameters"
                disabled={!canRunBackend || (builtKey !== null && !isStale) || !anchorA.timestamp || !anchorB.timestamp}>
                <Hammer />
                {builtKey === null ? 'Start Building' : isStale ? 'Rebuild Prism' : 'Prism Up to Date'}
              </Button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

// Mixing people, datasets or stays would produce artificial jumps in the
// speed estimate. The server can fall back to time of day for unlinked picks.
function calibrationPoints(a: SelectedAnchor, b: SelectedAnchor, datasets: Record<string, MapDataset>) {
  if (!a.trajectoryId || a.trajectoryId !== b.trajectoryId || a.userId !== b.userId) return [];
  const source = datasets[a.trajectoryId];
  if (!source) return [];
  return source.data.features.filter(f => f.geometry.type === 'Point'
    && f.properties?._timestamp >= a.timestamp && f.properties?._timestamp <= b.timestamp
    && (f.properties?._user_id == null ? undefined : String(f.properties._user_id)) === a.userId
  ).map(f => ({ type: 'Feature', geometry: f.geometry, properties: { _timestamp: f.properties!._timestamp } }));
}
