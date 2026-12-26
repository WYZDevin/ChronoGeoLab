import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WebMercatorViewport } from '@deck.gl/core';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import {
  DEFAULT_PRISM_VIEW,
  updatePrismView,
  selectPrismResult,
  editExplorerPoint,
  setTimeBudget,
  pickExplorerPoint,
  swapAnchors,
  clearExplorerAnchor,
  pickNewAnchors,
  setComputing,
  setReady,
  setOwnedIds,
  setRoadBoundary,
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
import type { MapDataset, SelectedAnchor } from '@/interfaces/map-types';
import { Diamond, X, ArrowLeftRight, Crosshair, Hammer, LocateFixed, ServerOff } from 'lucide-react';
import { Button } from './ui/button';
import { IconButton } from './ui/icon-button';
import { useResolvedCapabilities } from '@/services/execution-resolver';
import { BackendProgress } from './custom-components/backend-progress';
import { PrismPointEditor, PrismTimeBudget } from './prism-point-editor';
import { budgetMilliseconds, hasAnchorTime, MAX_BUDGET_MINUTES, parseLocalTime } from '@/utils/prism-anchors';
import { drivingArea, DRIVING_LIMIT_KM2, roadBoundary, type RoadSearch } from '@/utils/prism-road-area';
import { PrismModelParams, PrismResultControls, type RoadFile } from './prism-model-controls';
import { PolygonExposure } from './polygon-exposure';
import { PRISM_MODEL, PRISM_TOOL_ID, type RoadProgress } from '@/interfaces/prism';
import { prismFrame } from '@/services/prism-geometry';
import { makePrismResult, prismCamera, prismMapGroup } from '@/services/prism-result';
import { PresetControls } from './analysis-presets/preset-controls';
import { capturePrismPreset, prismPresetParams, type AnalysisPreset } from '@/services/analysis-presets';

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Identity of a buildable prism — anchors + params. Used to detect when the
 *  on-screen result has gone stale relative to the current configuration. */
const prismBuildKey = (a: SelectedAnchor, b: SelectedAnchor, params: PrismParams): string =>
  JSON.stringify([a, b, params]);

export function PrismExplorerPanel({ onSettings }: { onSettings: () => void }) {
  const { canRunBackend } = useResolvedCapabilities('space-time-prism');
  const dispatch = useAppDispatch();
  const { mode, anchorA, anchorB, drafts, budgetMinutes, params, ownedDatasetIds, ownedLayerIds, presetId } = useAppSelector(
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
  const [roadSearch, setRoadSearch] = useState<RoadSearch>('adaptive');
  const [progress, setProgress] = useState<RoadProgress | null>(null);
  const request = useRef<AbortController>();
  const builtArea = useRef(activeResearchArea);
  const hasAnchors = !!anchorA && !!anchorB;
  const start = anchorA && hasAnchorTime(anchorA) ? anchorA.timestamp : parseLocalTime(drafts.A?.time ?? '');
  const duration = budgetMilliseconds(budgetMinutes);
  const pointIssue = start === null ? 'Set the start date and time at A.'
    : duration === null ? `Set a time budget of up to ${MAX_BUDGET_MINUTES} minutes.`
      : params.minActivityMinutes * 60000 > duration ? 'Minimum activity exceeds the time budget.' : '';
  const canSetArea = params.speedMode === 'driving' && !roads && !activeResearchArea;
  const localArea = useMemo(
    () => canSetArea && anchorA && anchorB && !pointIssue ? drivingArea(anchorA, anchorB, params, roadSearch) : null,
    [canSetArea, anchorA, anchorB, pointIssue, params, roadSearch],
  );
  const adaptive = canSetArea && roadSearch === 'adaptive';
  const areaTooLarge = !adaptive && !!localArea && localArea.km2 > DRIVING_LIMIT_KM2;
  useEffect(() => {
    if (progress && mode === 'computing') {
      dispatch(setRoadBoundary(roadBoundary(progress.boxes, progress.nextBox)));
    } else {
      dispatch(setRoadBoundary(result && !editing && adaptive ? null : localArea?.boundary ?? null));
    }
  }, [dispatch, localArea, progress, mode, result, editing, adaptive]);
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
    if (!anchorA || !anchorB || pointIssue || areaTooLarge || !canRunBackend || mode !== 'ready') return;

    const id = ++computeIdRef.current;
    const controller = new AbortController();
    request.current = controller;
    setProgress(null);
    setComputeError(null);
    dispatch(setComputing());

    removePrismResult();

    try {
      if (!Number.isInteger(params.timeSlices) || params.timeSlices < 2 || params.timeSlices > 30) {
        throw new Error('Choose a whole number of time slices between 2 and 30.');
      }
      const calibrate = params.speedMode !== 'custom' && params.speedAdjustment === 'auto';
      const features = calibrate ? calibrationPoints(anchorA, anchorB, mapDatasets) : [];
      const raw = await backendApiService.executeTool(
        'space-time-prism', { type: 'FeatureCollection', features }, {
          _anchorA: anchorA, _anchorB: anchorB, prismMode: PRISM_MODEL,
          speedMode: params.speedMode, customSpeed: params.customSpeed,
          minActivityMinutes: params.minActivityMinutes, timeSlices: params.timeSlices,
          ...(params.speedMode !== 'custom' ? {
            speedAdjustment: params.speedAdjustment, speedFactor: params.speedFactor,
          } : {}),
          ...(roads ? { roadNetworkData: roads.data } : {}),
          ...(adaptive ? { roadSearch: 'adaptive' } : {}),
        }, { time: '_timestamp' }, undefined, activeResearchArea ?? (adaptive ? undefined : localArea?.boundary),
        controller.signal, undefined, adaptive ? event => {
          if (id === computeIdRef.current) setProgress(event);
        } : undefined,
      );
      if (id !== computeIdRef.current) return;
      if (!raw?.success) throw new Error(raw?.error ?? 'Prism computation failed.');
      const outputs = normalizeBackendResponse(raw, 'space-time-prism').outputs;
      const model = makePrismResult(outputs, params, raw.runMeta?.warnings ?? []);
      model.settings.roadSource = roads?.name ?? 'OpenStreetMap';
      if (adaptive && model.metrics.coverage_status !== 'complete') {
        throw new Error('The backend did not confirm road coverage. Check the backend version or choose a custom research area.');
      }
      if (activeResearchArea) model.settings.roadSearch = 'research-area';
      if (localArea && !adaptive) {
        model.settings.roadSearch = 'custom';
        model.settings.roadMarginKm = localArea.margin;
        model.settings.roadSearchBounds = localArea.bounds.join(',');
        model.warnings = [
          `Search limited to a ${localArea.margin} km margin around A and B. Routes outside this area may be missing.`,
          ...model.warnings,
        ];
      }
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
      setBuiltKey(prismBuildKey(anchorA, anchorB, params));
      builtArea.current = activeResearchArea;
      dispatch(setReady());
    } catch (err) {
      if (id === computeIdRef.current) {
        console.error('Prism explorer compute error:', err);
        setBuiltKey(null);
        const message = err instanceof Error ? err.message : 'Computation failed';
        setComputeError(localArea && !adaptive && message.includes('No directed route')
          ? message + ' Try increasing the road search margin to include detours.' : message);
        dispatch(setReady());
      }
    } finally {
      if (id === computeIdRef.current) {
        request.current = undefined;
        setProgress(null);
      }
    }
  }, [anchorA, anchorB, params, dispatch, mapDatasets, activeResearchArea, localArea, adaptive, areaTooLarge,
    removePrismResult, roads, pointIssue, canRunBackend, mode]);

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
      request.current?.abort();
    };
  }, []);

  const resetPrismResult = useCallback(() => {
    computeIdRef.current += 1;
    request.current?.abort();
    setProgress(null);
    if (ownedDatasetIds.length || ownedLayerIds.length) removePrismResult();
    setBuiltKey(null);
    setComputeError(null);
  }, [ownedDatasetIds, ownedLayerIds, removePrismResult]);

  // Starting or cancelling a map pick leaves the current analysis intact.
  const previousPoints = useRef([anchorA, anchorB]);
  useEffect(() => {
    const [a, b] = previousPoints.current;
    if (a === anchorA && b === anchorB) return;
    previousPoints.current = [anchorA, anchorB];
    if (mode !== 'computing') resetPrismResult();
  }, [anchorA, anchorB, mode, resetPrismResult]);

  const showPoints = useCallback((includeArea = false) => {
    const points = [anchorA, anchorB].filter((p): p is SelectedAnchor => p !== null);
    const map = document.getElementById('map-workspace');
    if (!map || !points.length) return;
    const boxes = includeArea && progress ? [...progress.boxes, ...(progress.nextBox ? [progress.nextBox] : [])]
      : includeArea && localArea ? [localArea.bounds] : [];
    const xs = boxes.length ? boxes.flatMap(b => [b[0], b[2]]) : points.map(p => p.lng);
    const ys = (boxes.length ? boxes.flatMap(b => [b[1], b[3]]) : points.map(p => p.lat))
      .map(lat => Math.max(-85, Math.min(85, lat)));
    const { longitude, latitude, zoom } = new WebMercatorViewport({ width: map.clientWidth, height: map.clientHeight })
      .fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]],
        { padding: 56, maxZoom: 15 });
    dispatch(setViewState({ longitude, latitude, zoom, pitch: 0, bearing: 0 }));
  }, [anchorA, anchorB, localArea, progress, dispatch]);

  useEffect(() => {
    if (mode === 'computing' && progress && (!progress.boxes.length || progress.phase === 'checking')) {
      showPoints(true);
    }
  }, [progress, mode, showPoints]);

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
  const showParameters = !result || editing || isStale;

  return (
    <aside aria-label="Prism Explorer" className="flex h-full flex-col">
      <div className="panel-heading justify-between py-2">
        <h2 className="flex min-w-0 items-center gap-2 max-[1200px]:text-base">
          <Diamond className="size-5 shrink-0 text-primary" /> Space-Time Prism Explorer
        </h2>
        <IconButton title="Close explorer" onClick={handleClose}><X /></IconButton>
      </div>
      <div className="panel-body space-y-4 p-4">
        <section className="space-y-3" aria-label="Anchor points">
          {showParameters && (
            <div className="space-y-1">
              <p className="text-label text-body" role="status">
                {isSelecting
                  ? <>Click a point on the map to set <strong>Anchor {mode === 'selectingA' ? 'A' : 'B'}</strong> or type coordinates below.</>
                  : <>Allow up to {MAX_BUDGET_MINUTES} minutes for travel and stops.</>}
              </p>
              <p className="text-xs text-muted-foreground">WGS84 · Local time ({timeZone})</p>
            </div>
          )}
          {(['A', 'B'] as const).map(slot => (
            <PrismPointEditor key={slot} slot={slot} anchor={slot === 'A' ? anchorA : anchorB} draft={drafts[slot]}
              compact={!showParameters} disabled={mode === 'computing'} active={mode === 'selecting' + slot}
              onEdit={() => setEditing(true)}
              onClear={() => dispatch(clearExplorerAnchor(slot))}
              onPick={() => dispatch(pickExplorerPoint(slot))}
              onChange={fields => dispatch(editExplorerPoint({ slot, fields }))}>
              {slot === 'B' && showParameters && <PrismTimeBudget value={budgetMinutes ?? ''} start={start} duration={duration}
                disabled={mode === 'computing'} onChange={value => dispatch(setTimeBudget(value))} />}
            </PrismPointEditor>
          ))}
          {(anchorA || anchorB) && (
            <div className="flex flex-wrap gap-1">
              {showParameters && <Button type="button" variant="ghost" size="sm" disabled={mode === 'computing'}
                className="text-xs" onClick={() => showPoints()}>
                <LocateFixed /> Show on map
              </Button>}
              {hasAnchors && <Button type="button" variant="ghost" size="sm" disabled={mode === 'computing'}
                className="text-xs" onClick={() => dispatch(swapAnchors())}>
                <ArrowLeftRight /> Swap
              </Button>}
              <Button type="button" variant="ghost" size="sm" disabled={mode === 'computing'} className="text-xs"
                onClick={() => dispatch(pickNewAnchors())}>
                <Crosshair /> New pair
              </Button>
            </div>
          )}
        </section>

        <hr />

        {result && !isStale && !isSelecting && (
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
            <h3 className="text-sm font-semibold text-foreground">Travel settings</h3>

            <fieldset disabled={mode === 'computing'}>
              <PrismModelParams key={parameterRevision} params={params} roads={roads}
                search={canSetArea ? roadSearch : undefined} localArea={localArea}
                onSearch={choice => { resetPrismResult(); setRoadSearch(choice); }}
                onShowArea={() => showPoints(true)}
                onRoads={file => { resetPrismResult(); setRoads(file); }} />
            </fieldset>
          </form>
        )}

        {result && !isSelecting && <PrismResultControls result={result} />}
        {result && !isStale && mode === 'ready' && (
          <div className="border-y">
            <PolygonExposure key={ownedDatasetIds[0]} source={{ kind: 'prism', prism: result }} />
          </div>
        )}
        <PresetControls toolId={PRISM_TOOL_ID} selectedId={presetId} disabled={mode === 'computing'} onApply={applyPreset}
          onSaved={saved => dispatch(setPrismPreset({ id: saved.id, params }))}
          getSettings={() => {
            if (parametersForm.current && !parametersForm.current.reportValidity()) {
              throw new Error('Correct the highlighted values before saving the preset.');
            }
            return capturePrismPreset(params);
          }} />
        {presetError && <p role="alert" className="text-xs text-destructive">{presetError}</p>}
      </div>

      {hasAnchors && showParameters && (
        <div className="panel-actions max-h-[40%] flex-col items-stretch overflow-auto">
          {mode === 'computing' ? (
            <>
              <BackendProgress label={progress
                ? `Round ${progress.round} · ${progress.phase === 'loading' ? 'Loading roads' : progress.phase === 'checking' ? 'Checking reachability' : 'Building prism'}`
                : adaptive ? 'Starting adaptive search…' : 'Computing space-time prism…'} />
              {adaptive && <div className="flex flex-wrap items-center justify-end gap-3 text-xs">
                {progress && <span role="status" className="mr-auto text-success">
                  {progress.areaKm2.toLocaleString(undefined, { maximumFractionDigits: 1 })} km² loaded
                  {progress.nextBox && <span className="text-primary-hover"> · Blue area loading</span>}
                </span>}
                {progress && <button type="button" onClick={() => showPoints(true)}
                  className="min-h-8 text-primary-hover hover:underline">Show area</button>}
                <button type="button" className="min-h-8 text-body hover:underline"
                  onClick={() => { resetPrismResult(); dispatch(setReady()); }}>Cancel</button>
              </div>}
            </>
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
              {pointIssue && !(budgetMinutes && duration === null) && (
                <p role="status" className="text-xs text-warning">{pointIssue}</p>
              )}
              {localArea && <div className="flex items-center justify-between gap-2 text-xs">
                <span role="status" className={areaTooLarge ? 'text-destructive' : 'text-body'}>
                  {adaptive ? 'Adaptive road search' : areaTooLarge ? 'Over 25,000 km². Reduce the search margin.'
                    : `Local search · ${localArea.margin} km margin`}
                </span>
                <button type="button" className="min-h-8 font-medium text-primary-hover hover:underline"
                  onClick={() => document.getElementById('prism-road-search')?.focus()}>Adjust</button>
              </div>}
              {isSelecting && <p role="status" className="text-xs text-muted-foreground">
                Pick a replacement on the map or press the active map button again to cancel.
              </p>}
              <Button type="submit" form="prism-parameters"
                disabled={!canRunBackend || (builtKey !== null && !isStale) || !!pointIssue || areaTooLarge || isSelecting}>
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
