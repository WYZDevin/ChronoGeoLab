import { Button } from './ui/button';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { setViewState, setMapStyle, pushAnchor, clearSelectedAnchor, setAnimationProgress, setAnimationPlaying } from '@/stores/map-slice';
import { usePrismDrawing } from '@/hooks/use-prism-drawing';
import { openPrismExplorer, setAnchorA, setAnchorB, selectPrismResult } from '@/stores/prism-explorer-slice';
import { addPin, removePin } from '@/stores/pin-slice';
import { selectResearchAreaGeoJSON } from '@/stores/research-area-slice';
import { createDeckLayers, createPinLayers, createPrismAnchorStems, createResearchAreaLayers } from '@/services/layer-factory';
import { activeCubeTimeline, cubeSlice } from '@/services/cube-playback';
import { WebMercatorViewport } from '@deck.gl/core';
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { MapViewState, PrismAnchorPair } from '@/interfaces/map-types';
import { Map, ScaleControl, type MapRef } from 'react-map-gl/maplibre';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { exportMapHTML } from '@/services/html-map-export';
import { exportStudioMapPNG } from '@/services/png-map-export';
import type { MapScene } from '@/html-map/snapshot';
import { MapControls } from './map-controls';
import { PrismAnchorMarkers } from './prism-anchor-markers';
import { PrismAnchorRow } from './prism-anchor-row';
import { getMapHoverInfo, type MapHoverInfo } from '@/utils/map-hover';
import { MapTooltip } from './map-tooltip';
import { resolveMapStyleProp, skyGradientClass } from '@/utils/map-styles';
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
  const [hoverInfo, setHoverInfo] = useState<MapHoverInfo | null>(null);
  const mapRef = useRef<MapRef>(null);
  const deckRef = useRef<DeckGLRef>(null);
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
  const pickingAnchor = prismMode === 'selectingA' || prismMode === 'selectingB';
  const result = useAppSelector(selectPrismResult);
  const prismView = useAppSelector(s => s.prismExplorer.view);
  const { drawing: prismDrawing, failed } = usePrismDrawing(result, prismView);
  const drawing = pickingAnchor ? undefined : prismDrawing;
  const flatDensity = viewState.pitch === 0 && animation.mode === 'window' && !trajectoryTimeWindow;
  const shownLayers = useMemo(() => {
    let visible = layerDescriptors;
    if (result) {
      if (pickingAnchor) visible = visible.filter(l => l.type !== 'prism');
      else if (prismView.focus) visible = visible.filter(l => l.type === 'prism');
      else if (!prismView.trajectory) visible = visible.filter(l => !l.trajectoryGroupId);
    }
    if (!flatDensity || !visible.some(l => l.cubeTimeline?.density)) return visible;
    return visible.filter(l => !l.config.densityAxis).map(l =>
      l.cubeTimeline?.density ? { ...l, config: { ...l.config, extruded: false, flatSlice: true } } : l);
  }, [result, pickingAnchor, prismView.focus, prismView.trajectory, layerDescriptors, flatDensity]);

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

  const pinOverlayLayers = useMemo(() => createPinLayers(pins), [pins]);

  // Research area boundary overlay — a stroked, lightly-filled polygon drawn
  // beneath analysis output so the user can see the clip region.
  const researchArea = useAppSelector(selectResearchAreaGeoJSON);
  const researchAreaEnabled = useAppSelector(s => s.researchArea.enabled);
  const researchAreaVisible = useAppSelector(s => s.researchArea.visible);
  const roadBoundary = useAppSelector(s => s.prismExplorer.roadBoundary);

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

  const displayedArea = roadBoundary ?? (researchAreaVisible ? researchArea : null);
  const researchAreaOverlayLayers = useMemo(
    () => createResearchAreaLayers(displayedArea, !!roadBoundary || researchAreaEnabled, false, !!roadBoundary),
    [displayedArea, roadBoundary, researchAreaEnabled],
  );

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
    setHoverInfo(getMapHoverInfo(info, prismOriginMs));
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
      lat = Number(props.latitude);
      lng = Number(props.longitude);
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
    if ((lng == null || lat == null) && pickingAnchor) {
      if (!info.coordinate || info.coordinate.length < 2) return;
      const [x, y] = info.coordinate;
      // Wrap repeated worlds and keep raw ground picks readable in the inputs.
      lng = Number((Math.abs(x) > 180 ? ((x + 180) % 360 + 360) % 360 - 180 : x).toFixed(6));
      lat = Number(y.toFixed(6));
      label = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    }
    if (lng == null || lat == null || !Number.isFinite(lng) || !Number.isFinite(lat)
      || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;

    const trajectoryId = layerDescriptors.find(l => l.id === clickedLayerId)?.trajectoryGroupId;
    const userId = props._user_id == null ? undefined : String(props._user_id);
    const anchor = { lng, lat, alt, timestamp, label, trajectoryId, userId };
    if (prismMode === 'selectingA') dispatch(setAnchorA(anchor));
    else if (prismMode === 'selectingB') dispatch(setAnchorB(anchor));
    else if (prismMode === 'idle') dispatch(pushAnchor(anchor));
  }, [dispatch, prismMode, pickingAnchor, pinMode, layerDescriptors]);

  // Backdrop for the transparent above-horizon region at high pitch — the map
  // paints no sky, so the container background shows through. Follows the
  // basemap (not the app theme): the map style setting only restyles the map.
  const skyClass = skyGradientClass(mapStyle);
  const scene: MapScene = {
    mapStyle, layers: shownLayers, datasets, drawing, anchors: visibleAnchors, pins,
    researchArea: roadBoundary ?? researchArea,
    researchAreaEnabled: !!roadBoundary || researchAreaEnabled,
    researchAreaVisible: !!roadBoundary || researchAreaVisible,
    trajectoryTimeWindow,
    progress: animation.currentProgress, mode: animation.mode,
    sliceCount: trajectoryTimeWindow ? 0 : animation.sliceCount,
  };

  return (
    <div
      className={`relative ${skyClass}`}
      style={{ width, height }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <DeckGL
        ref={deckRef}
        width={width}
        height={height}
        viewState={mutableViewState}
        onViewStateChange={onViewStateChange}
        onHover={onHover}
        onClick={onClick}
        getCursor={({ isDragging }) => isDragging ? 'grabbing'
          : pickingAnchor ? 'crosshair' : 'grab'}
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
      <MapControls width={width} height={height}
        canExport={Boolean((shownLayers.length || pins.length || researchArea?.features.length || visibleAnchors.some(Boolean))
          && (!result || drawing || failed))}
        onExport={() => exportMapHTML(deckRef.current?.deck, mapRef.current?.getMap(), scene)}
        onExportPNG={(options, signal) => exportStudioMapPNG(deckRef.current?.deck, mapRef.current?.getMap(), scene, options, signal)}
      />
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
// Anchor selection badge (shows A/B picks for Space-Time Prism)
// ---------------------------------------------------------------------------

function AnchorSelectionBadge({ anchors }: { anchors: PrismAnchorPair }) {
  const dispatch = useAppDispatch();
  const [anchorA, anchorB] = anchors;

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
        <Button size="sm" onClick={() => dispatch(openPrismExplorer())} className="mt-3 w-full">Build Space-Time Prism</Button>
      )}
    </section>
  );
}
