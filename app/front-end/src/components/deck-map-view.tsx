import { Button } from './ui/button';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { setViewState, setMapStyle, pushAnchor, clearAnchors, clearSelectedAnchor, setAnimationProgress, setAnimationPlaying } from '@/stores/map-slice';
import { usePrismDrawing } from '@/hooks/use-prism-drawing';
import { setAnchorA, setAnchorB, selectPrismResult } from '@/stores/prism-explorer-slice';
import { addPin, removePin, type Pin } from '@/stores/pin-slice';
import { selectResearchAreaGeoJSON } from '@/stores/research-area-slice';
import { createDeckLayers, createPrismAnchorStems } from '@/services/layer-factory';
import { ScatterplotLayer, LineLayer, GeoJsonLayer } from '@deck.gl/layers';
import { activeCubeTimeline, cubeSlice } from '@/services/cube-playback';
import { WebMercatorViewport } from '@deck.gl/core';
import type { FeatureCollection, TrajectoryTimeProperties } from '@/interfaces/data-interfaces';
import type { MapViewState, PrismAnchorPair, PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';
import type { RoadWindow } from '@/interfaces/prism';
import { Map, ScaleControl, type MapRef } from 'react-map-gl/maplibre';
import DeckGL from '@deck.gl/react';
import { MapControls } from './map-controls';
import { PrismIllustration } from './prism-illustration';
import { PrismAnchorLetter, PrismAnchorRow } from './prism-anchor-row';
import { PrismRoadTooltip } from './prism-road-tooltip';
import { resolveMapStyleProp, skyGradientClass } from '@/utils/map-styles';
import { formatAlignedTime } from '@/utils/axes-utils';
import { PROCESSED_HEIGHT_FIELD } from '@/utils/constants';
import 'maplibre-gl/dist/maplibre-gl.css';

type LngLatBounds = [[number, number], [number, number]];

/**
 * Bounding box of a polygon FeatureCollection (the research area). Walks nested
 * Polygon/MultiPolygon coordinate arrays down to [lng, lat] pairs. Returns null
 * when there are no finite coordinates.
 */
function researchAreaBounds(fc: FeatureCollection | null): LngLatBounds | null {
  if (!fc || fc.features.length === 0) return null;
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  const visit = (node: unknown): void => {
    if (Array.isArray(node) && typeof node[0] === 'number') {
      const [lng, lat] = node as number[];
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      return;
    }
    if (Array.isArray(node)) for (const child of node) visit(child);
  };
  for (const f of fc.features) {
    const geom = f.geometry as { coordinates?: unknown } | null;
    if (geom?.coordinates) visit(geom.coordinates);
  }
  if (!isFinite(minLng) || !isFinite(minLat)) return null;
  return [[minLng, minLat], [maxLng, maxLat]];
}

/**
 * View state that frames `bounds` within a `width`×`height` viewport, flattened
 * to a top-down view so the boundary reads clearly. Returns null if the
 * viewport has no size yet.
 */
function fitViewToBounds(bounds: LngLatBounds, width: number, height: number): Partial<MapViewState> | null {
  if (width <= 0 || height <= 0) return null;
  try {
    const { longitude, latitude, zoom } = new WebMercatorViewport({ width, height })
      .fitBounds(bounds, { padding: 48 });
    return {
      longitude,
      latitude,
      zoom: Math.min(Math.max(zoom, 1), 18),
      pitch: 0,
      bearing: 0,
      transitionDuration: 600,
    };
  } catch {
    return null;
  }
}

// Keys to hide from tooltip (internal/visual-only properties)
const TOOLTIP_HIDDEN_KEYS = new Set([
  '_geojson', '_layer_config', '_dataset_type', '_original_index',
  '_sequence', '_time_progress', '_is_stay_point', '_stay_cluster',
  '_interpolated_start',
]);

type HoverInfo = { x: number; y: number } & (
  | { properties: Record<string, unknown> }
  | { roadWindow: RoadWindow; originMs: number }
);

interface DeckMapViewProps {
  width: number;
  height: number;
}

export const DeckMapView: React.FC<DeckMapViewProps> = ({ width, height }) => {
  const dispatch = useAppDispatch();
  const {
    viewState, mapStyle, datasets, layers: layerDescriptors, selectedAnchors, animation, trajectoryTimeWindow,
  } = useAppSelector(s => s.map);
  const settingsMapStyle = useAppSelector(s => s.settings.defaultMapStyle);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const mapRef = useRef<MapRef>(null);
  useEffect(() => {
    mapRef.current?.resize();
  }, [width, height]);

  const animFrameRef = useRef<number>(0);
  const lastTickRef = useRef<number>(0);

  // Sync settings map style → map slice
  const effectiveStyle = settingsMapStyle === 'satellite' ? 'satellite'
    : settingsMapStyle === 'dark' ? 'dark-matter'
    : 'positron';

  useEffect(() => {
    if (effectiveStyle !== mapStyle) {
      dispatch(setMapStyle(effectiveStyle as 'positron' | 'dark-matter' | 'satellite'));
    }
  }, [effectiveStyle, mapStyle, dispatch]);

  // Track running progress in a ref to avoid stale closures in rAF
  const progressRef = useRef(animation.currentProgress);
  progressRef.current = animation.currentProgress;
  const accumRef = useRef(0);

  // Track loop setting in a ref so rAF closure sees latest value
  const loopRef = useRef(animation.loop);
  loopRef.current = animation.loop;

  const cubeCount = trajectoryTimeWindow ? undefined : activeCubeTimeline(layerDescriptors)?.count;

  // Animation loop — steps through discrete time slices when sliceCount > 0
  useEffect(() => {
    if (!animation.isPlaying) {
      cancelAnimationFrame(animFrameRef.current);
      return;
    }

    const speed = animation.speed;
    const slices = trajectoryTimeWindow ? 0 : cubeCount ?? animation.sliceCount;
    accumRef.current = 0;

    const tick = (now: number) => {
      if (lastTickRef.current === 0) lastTickRef.current = now;
      const dt = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;

      if (slices > 0) {
        // Discrete stepping: 1 slice per (baseDuration / sliceCount / speed) seconds
        // baseDuration = max(sliceCount * 0.3, 5) seconds at 1x → ≥0.3s per slice
        const baseDuration = Math.max(slices * 0.3, 5);
        const secsPerSlice = baseDuration / slices / speed;
        accumRef.current += dt;

        if (accumRef.current >= secsPerSlice) {
          accumRef.current -= secsPerSlice;
          const next = cubeCount
            ? (cubeSlice(progressRef.current, slices) + 2) / slices
            : progressRef.current + 1 / slices;
          // Leave the last cube slice visible for a full step when looping.
          if (next >= 1 && !(cubeCount && loopRef.current && next === 1)) {
            if (loopRef.current) {
              dispatch(setAnimationProgress(cubeCount ? 1 / slices : 0));
            } else {
              dispatch(setAnimationProgress(1));
              dispatch(setAnimationPlaying(false));
              return;
            }
          } else {
            dispatch(setAnimationProgress(next));
          }
        }
      } else {
        // Smooth continuous: 10 seconds to traverse 0→1 at 1x
        const step = (dt / 10) * speed;
        const next = progressRef.current + step;
        if (next >= 1) {
          if (loopRef.current) {
            dispatch(setAnimationProgress(0));
          } else {
            dispatch(setAnimationProgress(1));
            dispatch(setAnimationPlaying(false));
            return;
          }
        } else {
          dispatch(setAnimationProgress(next));
        }
      }

      animFrameRef.current = requestAnimationFrame(tick);
    };

    lastTickRef.current = 0;
    animFrameRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [animation.isPlaying, animation.speed, animation.sliceCount, cubeCount, trajectoryTimeWindow, dispatch]);

  // Prism explorer state (must be before layers memo that references these)
  const prismMode = useAppSelector(s => s.prismExplorer.mode);
  const prismAnchorA = useAppSelector(s => s.prismExplorer.anchorA);
  const prismAnchorB = useAppSelector(s => s.prismExplorer.anchorB);
  const isExplorerActive = prismMode !== 'idle';
  const result = useAppSelector(selectPrismResult);
  const prismView = useAppSelector(s => s.prismExplorer.view);
  const { drawing, failed } = usePrismDrawing(result, prismView);
  const shownLayers = useMemo(() => {
    if (!result) return layerDescriptors;
    if (prismView.focus) return layerDescriptors.filter(l => l.type === 'prism');
    return prismView.trajectory ? layerDescriptors : layerDescriptors.filter(l => !l.trajectoryGroupId);
  }, [result, prismView.focus, prismView.trajectory, layerDescriptors]);

  // Pin-point mode
  const pinMode = useAppSelector(s => s.pin.pinMode);
  const pins = useAppSelector(s => s.pin.pins);

  const visibleAnchors = useMemo<PrismAnchorPair>(() => {
    if (pinMode) return [null, null];
    if (drawing) return shownLayers.some(l => l.config.prismPart === 'anchors' && l.isVisible)
      ? drawing.anchorsPair : [null, null];
    return isExplorerActive ? [prismAnchorA, prismAnchorB] : selectedAnchors;
  }, [pinMode, isExplorerActive, prismAnchorA, prismAnchorB, selectedAnchors, drawing, shownLayers]);

  // Spread a plain copy — Immer freezes Redux state objects, but deck.gl's
  // controller mutates viewState (adds `padding`, `transitionDuration`, etc.)
  // maxPitch 85 lifts deck.gl's 60° default; 85 is MapLibre's hard ceiling.
  const mutableViewState = useMemo(() => ({ ...viewState, maxPitch: 85 }), [viewState]);

  // Build deck.gl layers from descriptors (ephemeral, not stored)
  const baseLayers = useMemo(
    () => createDeckLayers(
      shownLayers, datasets, animation.currentProgress, animation.mode,
      trajectoryTimeWindow ? 0 : animation.sliceCount, trajectoryTimeWindow, drawing,
    ),
    [shownLayers, datasets, animation.currentProgress, animation.mode, animation.sliceCount, trajectoryTimeWindow, drawing],
  );

  const anchorStems = useMemo(() => createPrismAnchorStems(visibleAnchors), [visibleAnchors]);

  // Dropped pins: a head at the feature's elevation with a stem down to the
  // ground (z = 0) and a ground contact dot. depthTest:false keeps them visible
  // through 3D geometry (cubes, prisms) they may sit inside.
  const pinOverlayLayers = useMemo(() => {
    if (pins.length === 0) return [];
    return [
      new LineLayer({
        id: 'pins-stem',
        data: pins,
        getSourcePosition: (d: Pin) => [d.lng, d.lat, d.alt ?? 0],
        getTargetPosition: (d: Pin) => [d.lng, d.lat, 0],
        getColor: [16, 185, 129, 220],
        getWidth: 2.5,
        widthUnits: 'pixels' as const,
        widthMinPixels: 1.5,
        pickable: false,
        parameters: { depthTest: false },
      }),
      new ScatterplotLayer({
        id: 'pins-head',
        data: pins,
        getPosition: (d: Pin) => [d.lng, d.lat, d.alt ?? 0],
        getFillColor: [16, 185, 129, 240],
        getLineColor: [255, 255, 255, 255],
        getRadius: 55,
        radiusUnits: 'meters' as const,
        radiusMinPixels: 7,
        radiusMaxPixels: 18,
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels' as const,
        getLineWidth: 2.5,
        pickable: true,
        parameters: { depthTest: false },
      }),
      new ScatterplotLayer({
        id: 'pins-ground',
        data: pins,
        getPosition: (d: Pin) => [d.lng, d.lat, 0],
        getFillColor: [16, 185, 129, 120],
        getRadius: 28,
        radiusUnits: 'meters' as const,
        radiusMinPixels: 3,
        radiusMaxPixels: 9,
        filled: true,
        stroked: false,
        pickable: false,
      }),
    ];
  }, [pins]);

  // Research area boundary overlay — a stroked, lightly-filled polygon drawn
  // beneath analysis output so the user can see the clip region.
  const researchArea = useAppSelector(selectResearchAreaGeoJSON);
  const researchAreaEnabled = useAppSelector(s => s.researchArea.enabled);
  const researchAreaVisible = useAppSelector(s => s.researchArea.visible);

  // When the research area is set or changed, frame it: fit the camera to the
  // boundary so the user immediately sees the area they defined. We remember the
  // last-fitted bounds and skip the initial mount (adopt a persisted area
  // without yanking the camera), so the zoom only fires on a genuine change.
  const fittedAreaSig = useRef<string | null>(null);
  const areaFitInitialized = useRef(false);
  useEffect(() => {
    const bounds = researchAreaBounds(researchArea);
    const sig = bounds ? bounds.flat().map(n => n.toFixed(5)).join(',') : null;
    if (!areaFitInitialized.current) {
      areaFitInitialized.current = true;
      fittedAreaSig.current = sig;
      return;
    }
    if (!sig || sig === fittedAreaSig.current) return;
    const view = bounds && fitViewToBounds(bounds, width, height);
    if (!view) return; // viewport not sized yet — retry when width/height land
    fittedAreaSig.current = sig;
    dispatch(setViewState(view));
  }, [researchArea, width, height, dispatch]);

  const researchAreaOverlayLayers = useMemo(() => {
    if (!researchAreaVisible || !researchArea || researchArea.features.length === 0) return [];
    const active = researchAreaEnabled;
    return [
      new GeoJsonLayer({
        id: 'research-area-boundary',
        data: researchArea as any,
        stroked: true,
        filled: true,
        getFillColor: active ? [16, 185, 129, 25] : [120, 120, 120, 15],
        getLineColor: active ? [16, 185, 129, 220] : [120, 120, 120, 160],
        getLineWidth: 2,
        lineWidthUnits: 'pixels' as const,
        lineWidthMinPixels: 2,
        pickable: false,
        parameters: { depthTest: false },
      }),
    ];
  }, [researchArea, researchAreaEnabled, researchAreaVisible]);

  const deckLayers = useMemo(
    () => [...researchAreaOverlayLayers, ...baseLayers, ...anchorStems, ...pinOverlayLayers],
    [researchAreaOverlayLayers, baseLayers, anchorStems, pinOverlayLayers],
  );

  const mapStyleProp = resolveMapStyleProp(mapStyle);

  const onViewStateChange = useCallback(
    (params: { viewState: Record<string, unknown> }) => {
      const vs = params.viewState;
      dispatch(setViewState({
        longitude: vs.longitude as number,
        latitude: vs.latitude as number,
        zoom: vs.zoom as number,
        pitch: vs.pitch as number,
        bearing: vs.bearing as number,
      }));
    },
    [dispatch],
  );

  const prismOriginMs = drawing?.anchorsPair[0].timestamp;
  const onHover = useCallback((info: { x: number; y: number; object?: unknown }) => {
    if (!info.object) {
      setHoverInfo(null);
      return;
    }

    // Extract properties from different layer types
    const obj = info.object as Record<string, unknown>;
    if (prismOriginMs != null && Array.isArray(obj.roadWindow) && obj.roadWindow.length === 5 && obj.roadWindow.every(Number.isFinite)) {
      setHoverInfo({ x: info.x, y: info.y, roadWindow: obj.roadWindow as RoadWindow, originMs: prismOriginMs });
      return;
    }
    let properties: Record<string, unknown> | null = null;

    if (obj.properties && typeof obj.properties === 'object') {
      // GeoJSON feature (GeoJsonLayer, ScatterplotLayer)
      properties = obj.properties as Record<string, unknown>;
    } else if (obj.source && obj.properties) {
      // Line segment with attached properties (LineLayer)
      properties = obj.properties as Record<string, unknown>;
    } else if (obj.source && obj.target) {
      // Line segment without properties (axes)
      return;
    }

    if (!properties || Object.keys(properties).length === 0) {
      setHoverInfo(null);
      return;
    }

    // PPA reachable-roads segments carry ~25 backend bookkeeping fields
    // (raw seconds, edge IDs, multiple dwell quantiles, etc.). End users
    // only care about: which road, how long it takes to reach it, how
    // much time is left to do something there, and which sample it came
    // from. Detect the segment by its PPA-specific signature and replace
    // the dump with a curated, already-humanised map.
    if ('edge_id' in properties && 'activity_sec_min' in properties) {
      const ppa = buildPpaTooltipProps(properties);
      if (Object.keys(ppa).length === 0) {
        setHoverInfo(null);
      } else {
        setHoverInfo({ x: info.x, y: info.y, properties: ppa });
      }
      return;
    }

    // Space-Time Cube voxels: surface the environmental exposure value (mean
    // env_value aggregated into the cell) front and centre, alongside the point
    // count and slice time. The raw feature otherwise dumps z, slice index,
    // extrusion height and time-order bookkeeping into the tooltip. Detected by
    // the cell signature (time_slice_index + count) because deck-adapter strips
    // _dataset_type from feature properties before rendering.
    if (('time_slice_index' in properties || properties.ground_projection) && 'count' in properties) {
      const cube = buildCubeTooltipProps(properties);
      if (Object.keys(cube).length === 0) {
        setHoverInfo(null);
      } else {
        setHoverInfo({ x: info.x, y: info.y, properties: cube });
      }
      return;
    }

    const times: TrajectoryTimeProperties = properties;
    const displayTime = typeof times._elapsed_ms === 'number' && Number.isFinite(times._elapsed_ms)
      ? formatAlignedTime(times._elapsed_ms)
      : undefined;

    if (typeof properties._stay_start_ms === 'number' &&
        typeof properties._stay_end_ms === 'number') {
      const stay = {
        User: properties._user_id,
        Location: properties._stay_label,
        'Original Start (UTC)': new Date(properties._stay_start_ms).toISOString(),
        'Original End (UTC)': new Date(properties._stay_end_ms).toISOString(),
        'Display Midpoint': displayTime,
        'Duration (seconds)': properties._stay_duration,
        'GPS Points': properties._stay_point_count,
      };
      setHoverInfo({
        x: info.x,
        y: info.y,
        properties: Object.fromEntries(Object.entries(stay).filter(([, value]) => value != null)),
      });
      return;
    }

    // Filter out internal keys
    const originalTime = times._original_timestamp_ms;
    const filtered: Record<string, unknown> = { ...properties };
    if (typeof originalTime === 'number' && Number.isFinite(originalTime)) {
      delete filtered._timestamp;
      delete filtered._original_timestamp_ms;
      delete filtered._elapsed_ms;
      filtered['Original Time (UTC)'] = new Date(originalTime).toISOString();
      if (properties._interpolated_start && typeof times._timestamp === 'number') {
        filtered['Clipped Start'] = displayTime ?? new Date(times._timestamp).toISOString();
      } else if (displayTime) {
        filtered['Display Time'] = displayTime;
      }
    }
    for (const [k, v] of Object.entries(filtered)) {
      if (TOOLTIP_HIDDEN_KEYS.has(k) || k.startsWith('_layer_') || v == null) {
        delete filtered[k];
      }
    }

    if (Object.keys(filtered).length === 0) {
      setHoverInfo(null);
      return;
    }

    setHoverInfo({ x: info.x, y: info.y, properties: filtered });
  }, [prismOriginMs]);

  // Click handler — routes to explorer or legacy anchors
  const onClick = useCallback((info: { object?: unknown; coordinate?: number[] }) => {
    const obj = info.object as Record<string, unknown> | undefined;

    // Clicking an existing pin removes just that pin (works in any mode).
    const clickedLayerId = (info as { layer?: { id?: string } }).layer?.id;
    if (clickedLayerId === 'pins-head' && typeof obj?.id === 'string') {
      dispatch(removePin(obj.id));
      return;
    }

    const props = ((obj?.properties ?? {}) as Record<string, unknown>);

    let lng: number | undefined;
    let lat: number | undefined;
    let alt = 0;
    let timestamp = 0;
    let label = 'Map Click';

    if (props.latitude != null && props.longitude != null) {
      lat = props.latitude as number;
      lng = props.longitude as number;
      alt = (props[PROCESSED_HEIGHT_FIELD] as number) ?? 0;
      timestamp = (props._timestamp as number) ?? 0;
      const stayId = props._stay_id as number | undefined;
      label = stayId != null
        ? `Stay #${stayId}`
        : pinMode && timestamp
          ? `Point at ${new Date(timestamp).toLocaleTimeString()}`
          : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    }

    // Pin-point mode: drop a pin at the clicked feature (or raw ground point)
    // and anchor it to the ground. The space-time prism is disabled here.
    if (pinMode) {
      let plng = lng;
      let plat = lat;
      let palt = alt;
      if ((plng == null || plat == null) && info.coordinate && info.coordinate.length >= 2) {
        plng = info.coordinate[0];
        plat = info.coordinate[1];
        palt = 0;
      }
      if (plng != null && plat != null) {
        dispatch(addPin({
          lng: plng,
          lat: plat,
          alt: palt,
          label: label === 'Map Click' ? `${plat.toFixed(4)}, ${plng.toFixed(4)}` : label,
        }));
      }
      return;
    }

    // When setting prism explorer anchors, fall back to the raw map coordinate
    // so the user can click anywhere on the map (not just on GPS point features).
    if ((lng == null || lat == null) && (prismMode === 'selectingA' || prismMode === 'selectingB')) {
      if (info.coordinate && info.coordinate.length >= 2) {
        lng = info.coordinate[0];
        lat = info.coordinate[1];
        label = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      }
    }

    if (lng == null || lat == null) return;

    const trajectoryId = layerDescriptors.find(l => l.id === clickedLayerId)?.trajectoryGroupId;
    const userId = props._user_id == null ? undefined : String(props._user_id);
    const anchor = { lng, lat, alt, timestamp, label, trajectoryId, userId };
    if (prismMode === 'selectingA') dispatch(setAnchorA(anchor));
    else if (prismMode === 'selectingB') dispatch(setAnchorB(anchor));
    else if (prismMode === 'idle') dispatch(pushAnchor(anchor));
  }, [dispatch, prismMode, pinMode, layerDescriptors]);

  // Backdrop for the transparent above-horizon region at high pitch — the map
  // paints no sky, so the container background shows through. Follows the
  // basemap (not the app theme): the map style setting only restyles the map.
  const skyClass = skyGradientClass(mapStyle);

  return (
    <div
      className={`relative ${skyClass}`}
      style={{ width, height }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <DeckGL
        width={width}
        height={height}
        viewState={mutableViewState}
        onViewStateChange={onViewStateChange}
        onHover={onHover}
        onClick={onClick}
        layers={deckLayers}
        controller={{ dragRotate: true }}
      >
        <Map ref={mapRef} mapStyle={mapStyleProp} style={{ width, height }} maxPitch={85}>
          <ScaleControl position="bottom-left" maxWidth={100} />
        </Map>
      </DeckGL>
      {(visibleAnchors[0] || visibleAnchors[1]) && (
        <PrismAnchorMarkers anchors={visibleAnchors} viewState={viewState} width={width} height={height} />
      )}
      <MapControls width={width} />
      {!result && <PrismIllustration />}
      <div className="pointer-events-none absolute top-4 left-16 z-10 flex max-w-[min(20rem,calc(100%-19rem))] flex-col gap-2">
      {failed && (
        <span role="alert" className="map-surface bg-danger-surface p-2 text-xs text-destructive">
          Prism rendering failed. Try a smaller time window or export the computed result.
        </span>
      )}
      {drawing?.flatNetwork && (
        <span className="map-surface p-2 text-xs">
          These road slices form only points or lines, so there is no 3D hull to display.
        </span>
      )}
      {drawing?.roadSummary && (
        <span className="map-surface p-2 text-xs">
          Showing {drawing.roadSummary.shown.toLocaleString()} of {drawing.roadSummary.total.toLocaleString()} road
          segments. Analysis and export use all roads.
        </span>
      )}
      {drawing?.limited && (
        <span className="map-surface bg-warning-surface p-2 text-xs text-warning">
          Dense network · overview simplified for display. Single slices and GeoJSON retain all intervals.
        </span>
      )}
      </div>
      {!isExplorerActive && !pinMode && (selectedAnchors[0] || selectedAnchors[1]) && (
        <AnchorSelectionBadge anchors={selectedAnchors} />
      )}
      {hoverInfo && <MapTooltip info={hoverInfo} width={width} height={height} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Tooltip component
// ---------------------------------------------------------------------------

function MapTooltip({ info, width, height }: { info: HoverInfo; width: number; height: number }) {
  const road = 'roadWindow' in info;
  const placeLeft = info.x > width / 2;
  const roadWidth = Math.min(320, width - 16);
  const roadLeft = placeLeft ? info.x - roadWidth - 12 : info.x + 12;
  const horizontal = road
    ? { width: roadWidth, left: Math.max(8, Math.min(width - roadWidth - 8, roadLeft)) }
    : { maxWidth: Math.min(320, width / 2 - 16), ...(placeLeft ? { right: width - info.x + 12 } : { left: info.x + 12 }) };

  return (
    <div
      role="tooltip"
      data-testid="map-tooltip"
      className={`pointer-events-none absolute z-20 px-3 py-2 text-xs ${road ? 'map-surface' : 'rounded-lg bg-gray-900/90 text-white shadow-lg'}`}
      style={{
        ...horizontal,
        ...(info.y > height / 2 ? { bottom: height - info.y + 12 } : { top: info.y + 12 }),
        ...(!road && { maxHeight: height / 2 - 16, overflow: 'hidden' }),
      }}
    >
      {road ? <PrismRoadTooltip roadWindow={info.roadWindow} originMs={info.originMs} /> : (
        <table className="border-collapse">
          <tbody>
            {Object.entries(info.properties).map(([key, value]) => (
              <tr key={key}>
                <td className="pr-3 py-0.5 text-gray-200 font-medium break-words align-top">
                  {formatKey(key)}
                </td>
                <td className="py-0.5 text-gray-100 break-all max-w-[180px]">
                  {formatValue(value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Anchor selection badge (shows A/B picks for Space-Time Prism)
// ---------------------------------------------------------------------------

function AnchorSelectionBadge({ anchors }: { anchors: PrismAnchorPair }) {
  const dispatch = useAppDispatch();
  const [anchorA, anchorB] = anchors;

  const handleBuildPrism = () => {
    if (!anchorA || !anchorB) return;
    dispatch(setAnchorA(anchorA));
    dispatch(setAnchorB(anchorB));
    dispatch(clearAnchors());
  };

  return (
    <section aria-label="Prism Anchors" className="map-surface absolute top-[68px] left-16 z-10 w-72 max-w-[calc(100%-5rem)] p-3">
      <div className="mb-2 text-sm font-semibold text-foreground">
        Prism Anchors
      </div>
      <div className="space-y-1">
        <PrismAnchorRow slot="A" anchor={anchorA} active={!anchorA} onClear={() => dispatch(clearSelectedAnchor('A'))} />
        <PrismAnchorRow slot="B" anchor={anchorB} active={!!anchorA && !anchorB} onClear={() => dispatch(clearSelectedAnchor('B'))} />
      </div>
      {anchorA && anchorB && (
        <Button size="sm" onClick={handleBuildPrism} className="mt-3 w-full">Build Space-Time Prism</Button>
      )}
    </section>
  );
}

function PrismAnchorMarkers({ anchors, viewState, width, height }: {
  anchors: PrismAnchorPair;
  viewState: MapViewState;
  width: number;
  height: number;
}) {
  const viewport = new WebMercatorViewport({ ...viewState, width, height });
  const project = (anchor: SelectedAnchor | null) => {
    if (!anchor) return null;
    const [x, y, z] = viewport.project([anchor.lng, anchor.lat, anchor.alt]);
    if (!(z >= -1 && z <= 1 && x >= 0 && x <= width && y >= 0 && y <= height)) return null;
    return { x, y };
  };

  const a = project(anchors[0]);
  const b = project(anchors[1]);
  // Two different times can share a map position, especially in the top-down view.
  let offsetA = 0;
  if (a && b && Math.abs(a.y - b.y) < 26) {
    const gap = b.x - a.x;
    offsetA = Math.max(0, (42 - Math.abs(gap)) / 2) * (gap < 0 ? 1 : -1);
  }

  const markers: { slot: PrismAnchorSlot; position: typeof a; offset: number }[] = [
    { slot: 'A', position: a, offset: offsetA },
    { slot: 'B', position: b, offset: -offsetA },
  ];
  return (
    <div className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      {markers.map(({ slot, position, offset }) => position && (
        <div key={slot} className="absolute" style={{ left: position.x, top: position.y }}>
          {offset !== 0 && (
            <>
              <span aria-hidden="true" className="absolute h-px bg-slate-800 ring-1 ring-white"
                style={{ left: Math.min(0, offset), width: Math.abs(offset) }} />
              <span aria-hidden="true" className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-800 ring-1 ring-white" />
            </>
          )}
          <span
            role="img"
            aria-label={`Anchor ${slot} on map`}
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full shadow-md ring-2 ring-white"
            style={{ left: offset }}
          >
            <PrismAnchorLetter slot={slot} />
          </span>
        </div>
      ))}
    </div>
  );
}

function buildPpaTooltipProps(properties: Record<string, unknown>): Record<string, unknown> {
  // PPA-only fields: the two quantities the PPA engine actually computes
  // per reachable segment. Everything else (road type, GPS sampling
  // timestamps, cluster bookkeeping) is intentionally omitted.
  const out: Record<string, unknown> = {};

  const dwellMin = formatSecondsAsMin(properties.activity_sec_mid);
  if (dwellMin) out['Dwell time'] = dwellMin;

  const travelMin = formatSecondsAsMin(properties.travel_sec_mid);
  if (travelMin) out['Travel time'] = travelMin;

  return out;
}

function buildCubeTooltipProps(properties: Record<string, unknown>): Record<string, unknown> {
  // Space-Time Cube cells carry a handful of useful fields among internal
  // bookkeeping. Show the exposure value (mean env_value) when an environment
  // dataset was joined, plus the point count and the slice time.
  const out: Record<string, unknown> = {};

  if (typeof properties.person_minutes === 'number') {
    out['Estimated person-minutes'] = Number(properties.person_minutes.toPrecision(5));
    out['Unique individuals'] = properties.unique_individuals;
    if (properties.time_range) out['Interval (UTC)'] = properties.time_range;
  }

  const exposure = properties.env_value;
  if (properties.cube_measure === 'dynamic_exposure') {
    const unit = properties.env_unit;
    out['Mean · ' + properties.env_field] = typeof exposure === 'number' ? exposure.toFixed(2) + ' ' + unit : 'No match';
    if (typeof properties.exposure_integral === 'number') {
      out['Cumulative exposure'] = properties.exposure_integral.toFixed(3) + ' ' + unit + '·h';
    }
    if (typeof properties.exposure_coverage === 'number') {
      out['Exposure coverage'] = (100 * properties.exposure_coverage).toFixed(1) + '%';
    }
    if (typeof properties.matched_minutes === 'number') out['Matched minutes'] = properties.matched_minutes.toFixed(2);
    if (typeof properties.above_threshold_minutes === 'number') {
      out['Minutes above ' + properties.exposure_threshold + ' ' + unit] = properties.above_threshold_minutes.toFixed(2);
    }
  } else if (typeof exposure === 'number' && Number.isFinite(exposure)) {
    out['Exposure'] = exposure.toFixed(2);
  }

  const count = properties.count;
  if (typeof count === 'number' && Number.isFinite(count)) {
    out['Points'] = count;
  }

  const timeValue = properties.time_value;
  if (typeof timeValue === 'string' && !out['Interval (UTC)']) {
    const d = new Date(timeValue);
    if (!isNaN(d.getTime())) out['Time'] = d.toLocaleString();
  }

  return out;
}

function formatSecondsAsMin(value: unknown): string | null {
  const secs = Number(value);
  if (!Number.isFinite(secs) || secs < 0) return null;
  const mins = secs / 60;
  if (mins < 1) return `${Math.round(secs)} s`;
  if (mins < 10) return `${mins.toFixed(1)} min`;
  return `${Math.round(mins)} min`;
}

function formatKey(key: string): string {
  // Convert _snake_case to Title Case
  return key
    .replace(/^_+/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function formatValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return value.toLocaleString();
    return value.toFixed(4);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === 'object') return JSON.stringify(value);
  const str = String(value);
  return str.length > 60 ? str.slice(0, 57) + '...' : str;
}
