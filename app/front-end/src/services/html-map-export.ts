import type { Deck, WebMercatorViewport } from '@deck.gl/core';
import type { Map as Basemap } from 'maplibre-gl';
import type { HTMLExportJob, MapScene, MapSnapshot } from '@/html-map/snapshot';
import { captureAttribution, captureCanvas, downloadMapFile } from './map-export-utils';

export async function exportMapHTML(deck: Deck | undefined, map: Basemap | undefined, scene: MapScene) {
  const canvas = deck?.getCanvas();
  const viewport = deck?.isInitialized ? deck.getViewports()[0] as WebMercatorViewport | undefined : undefined;
  if (!deck || !canvas || !viewport) throw new Error('The map is still loading. Try again in a moment.');

  // Read both WebGL buffers in the same task as their redraw. Browsers can
  // clear them after compositing when preserveDrawingBuffer is disabled.
  map?.redraw();
  const basemapImage = map ? captureCanvas(map.getCanvas()) : null;
  deck.redraw('HTML export');
  const { longitude, latitude, zoom, pitch, bearing, width, height } = viewport;
  const datasetIds = new Set(scene.layers.map(layer => layer.datasetId));
  const windowGroup = scene.trajectoryTimeWindow?.groupId;
  if (windowGroup && scene.layers.some(layer => layer.trajectoryGroupId === windowGroup)) datasetIds.add(windowGroup);
  const snapshot: MapSnapshot = {
    ...scene, datasets: Object.fromEntries(Object.entries(scene.datasets).filter(([id]) => datasetIds.has(id))),
    viewState: { longitude, latitude, zoom, pitch, bearing }, width, height,
    attribution: captureAttribution(map),
  };
  const [overlay, basemap, { default: script }, { default: css }] = await Promise.all([
    captureCanvas(canvas), basemapImage, import('virtual:html-map-viewer'), import('../index.css?inline'),
  ]);

  const worker = new Worker(new URL('../html-map/export.worker.ts', import.meta.url), { type: 'module' });
  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data.blob);
      worker.onerror = () => reject(new Error('Could not create the HTML file. Please try again.'));
      worker.postMessage({ jobId: 1, snapshot, basemap, overlay, script, css } satisfies HTMLExportJob);
    });
    downloadMapFile(blob, `chronogeolab-map-${new Date().toISOString().slice(0, 10)}.html`);
  } finally {
    worker.terminate();
  }
}
