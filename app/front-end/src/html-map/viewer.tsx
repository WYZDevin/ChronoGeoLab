import { useCallback, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DeckGL, { type DeckGLRef } from '@deck.gl/react';
import { WebMercatorViewport, type Viewport } from '@deck.gl/core';
import { createDeckLayers, createPinLayers, createPrismAnchorStems, createResearchAreaLayers } from '@/services/layer-factory';
import { getMapHoverInfo, type MapHoverInfo } from '@/utils/map-hover';
import { MapTooltip } from '@/components/map-tooltip';
import { PrismAnchorMarkers } from '@/components/prism-anchor-markers';
import { PngExportDialog } from '@/components/png-export-dialog';
import { exportMapPNG } from '@/services/png-map-export';
import { drawSavedBasemap } from './draw-saved-basemap';
import type { MapViewState, PrismAnchorPair } from '@/interfaces/map-types';
import { FeatureTable, mapTables } from './feature-table';
import { ExportLegend, type OverlayVisibility } from './legend';
import type { MapSnapshot } from './snapshot';

const map: MapSnapshot = JSON.parse(document.getElementById('map-data')!.textContent!);
const tables = mapTables(map);
const savedImage = document.querySelector<HTMLImageElement>('#saved-basemap');
const basemap = savedImage?.src;
const preview = document.querySelector<HTMLImageElement>('#saved-overlay')!.src;
const savedViewport = new WebMercatorViewport({ ...map.viewState, width: map.width, height: map.height });
const noAnchors: PrismAnchorPair = [null, null];

// Restrict deck's Mercator-to-pixel projection to the ground plane (z = 0).
// Composing the current projection with the inverse saved projection keeps
// the captured basemap registered under the geometry through pan, tilt and zoom.
function groundProjection(viewport: Viewport) {
  const m = viewport.pixelProjectionMatrix;
  return new DOMMatrix([
    m[0], m[1], 0, m[3], m[4], m[5], 0, m[7],
    0, 0, 1, 0, m[12], m[13], 0, m[15],
  ]);
}
const pixelsToGround = groundProjection(savedViewport).inverse();

const labels = new Map<string, string>([['pins-head', 'Pins'], ['research-area-boundary', 'Research area']]);
for (const layer of map.layers) {
  labels.set(layer.id, layer.label);
  if (layer.type === 'prism') {
    labels.set(layer.id + '-lines', layer.label);
    labels.set(layer.id + '-points', layer.label);
  }
}
const savedOverlays: OverlayVisibility = { basemap: true, area: map.researchAreaVisible ?? true, pins: true, anchors: true };
const originMs = map.drawing?.anchorsPair[0].timestamp;

function MapPanel() {
  const [view, setView] = useState<MapViewState>(map.viewState);
  const [layers, setLayers] = useState(map.layers);
  const [overlay, setOverlay] = useState(savedOverlays);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState<MapHoverInfo | null>(null);
  const overCanvas = useRef(false);
  const deckRef = useRef<DeckGLRef<null>>(null);
  const [staticMap, setStaticMap] = useState(typeof WebGL2RenderingContext === 'undefined');
  const anchors = map.drawing
    ? (layers.some(layer => layer.isVisible && layer.config.prismPart === 'anchors') ? map.drawing.anchorsPair : noAnchors)
    : (overlay.anchors ? map.anchors : noAnchors);
  const dataLayers = useMemo(() => createDeckLayers(layers, map.datasets, map.progress, map.mode,
    map.sliceCount, map.trajectoryTimeWindow, map.drawing), [layers]);
  const renderedLayers = useMemo(() => [
    ...createResearchAreaLayers(overlay.area ? map.researchArea : null, map.researchAreaEnabled, true),
    ...dataLayers, ...createPrismAnchorStems(anchors), ...createPinLayers(overlay.pins ? map.pins : []),
  ], [dataLayers, anchors, overlay.area, overlay.pins]);

  const toggleLayer = useCallback((id: string, checked: boolean) => {
    setHover(null);
    setLayers(current => current.map(layer => layer.id === id ? { ...layer, isVisible: checked } : layer));
  }, []);
  const toggleOverlay = useCallback((key: keyof OverlayVisibility, checked: boolean) => {
    setHover(null);
    setOverlay(current => ({ ...current, [key]: checked }));
  }, []);

  return (
    <section aria-label="Map" className={`relative isolate overflow-hidden ${map.mapStyle === 'dark-matter'
      ? 'bg-gradient-to-b from-gray-950 to-gray-700' : 'bg-gradient-to-b from-muted to-background'}`}>
      {staticMap ? <>
        <svg role="img" aria-label="Saved map view" className="absolute size-full" viewBox={`0 0 ${map.width} ${map.height}`}>
          {basemap && <image href={basemap} width={map.width} height={map.height} />}
          <image href={preview} width={map.width} height={map.height} />
          {map.anchors.some(Boolean) && <foreignObject width={map.width} height={map.height}>
            <div className="relative size-full"><PrismAnchorMarkers anchors={map.anchors} viewState={map.viewState} width={map.width} height={map.height} /></div>
          </foreignObject>}
        </svg>
        <p role="status" className="map-surface absolute top-3 left-3 max-w-[calc(100%-1.5rem)] p-2 text-xs">
          Showing the saved image. Interactive layers and hover require WebGL 2.
        </p>
      </> : <>
        <div className="absolute inset-0" onPointerEnter={() => { overCanvas.current = true; }}
          onPointerLeave={() => { overCanvas.current = false; setHover(null); }}>
          <DeckGL<null> ref={deckRef} viewState={{ ...view, maxPitch: 85 }} controller={{ dragRotate: true }} layers={renderedLayers}
            pickingRadius={4} onResize={setSize}
            onHover={info => {
              if (overCanvas.current) setHover(getMapHoverInfo(info, originMs, info.layer ? labels.get(info.layer.id) : undefined));
            }}
            onViewStateChange={({ viewState }) => {
              setHover(null);
              setView({ longitude: viewState.longitude, latitude: viewState.latitude, zoom: viewState.zoom,
                pitch: viewState.pitch ?? 0, bearing: viewState.bearing ?? 0 });
            }}
            onError={() => { setLayers(map.layers); setOverlay(savedOverlays); setHover(null); setStaticMap(true); }}>
            {({ viewport }) => basemap && overlay.basemap
              ? <img alt="" src={basemap} width={map.width} height={map.height}
                className="pointer-events-none absolute top-0 left-0 -z-10 max-w-none origin-top-left"
                style={{ transform: groundProjection(viewport).multiply(pixelsToGround).toString() }} /> : null}
          </DeckGL>
        </div>
        {size.width > 0 && anchors.some(Boolean) && <PrismAnchorMarkers anchors={anchors} viewState={view} {...size} onHover={setHover} />}
        {hover && <MapTooltip info={hover} {...size} />}
        <div role="group" aria-label="Map navigation" className="map-surface absolute top-3 left-3 flex divide-x [&_button]:min-h-9 [&_button]:min-w-9 [&_button]:px-2">
          <button aria-label="Zoom in" onClick={() => setView({ ...view, zoom: Math.min(20, view.zoom + 1) })}>+</button>
          <button aria-label="Zoom out" onClick={() => setView({ ...view, zoom: Math.max(0, view.zoom - 1) })}>−</button>
          <button onClick={() => setView(map.viewState)}>Reset view</button>
        </div>
        <div className="absolute top-3 right-3">
          <PngExportDialog {...size} disabled={!size.width} savedBasemap={!!savedImage && overlay.basemap}
            onExport={(options, signal) => exportMapPNG(deckRef.current?.deck, {
              ...map, layers, anchors, pins: overlay.pins ? map.pins : [], researchAreaVisible: overlay.area,
            }, options, signal, async (ctx, viewport) => {
              if (savedImage && overlay.basemap) {
                await savedImage.decode();
                drawSavedBasemap(ctx, savedImage, map.width, map.height, viewport, groundProjection(viewport).multiply(pixelsToGround));
              }
              return map.attribution.map(part => part.text).join('').trim();
            })} />
        </div>
      </>}
      <ExportLegend map={map} layers={layers} overlay={overlay} hasBasemap={!!basemap} disabled={staticMap}
        onLayer={toggleLayer} onOverlay={toggleOverlay} />
      {map.attribution.length > 0 && <small className="absolute right-0 bottom-0 max-w-full bg-white/90 px-1 text-gray-800">
        {map.attribution.map(({ text, href }, i) => href
          ? <a key={i} href={href} target="_blank" rel="noreferrer" className="underline">{text}</a>
          : text)}
      </small>}
    </section>
  );
}

function Viewer() {
  return (
    <main className="grid h-dvh grid-rows-[auto_minmax(0,1fr)]">
      <header className="workspace-header min-h-[52px]"><h1 className="text-lg font-semibold">ChronoGeoLab map</h1></header>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_minmax(0,40%)] md:grid-cols-[minmax(0,1fr)_clamp(336px,30vw,480px)] md:grid-rows-1">
        <MapPanel />
        <aside className="flex min-h-0 min-w-0 flex-col border-t bg-background md:border-t-0 md:border-l">
          <FeatureTable tables={tables} />
        </aside>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Viewer />);
