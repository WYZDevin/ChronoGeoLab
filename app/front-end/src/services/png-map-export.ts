import type { Deck, Viewport } from '@deck.gl/core';
import type { Map as Basemap } from 'maplibre-gl';
import type { MapScene } from '@/html-map/snapshot';
import { exportMapAsImage } from './export-service';
import { captureAttribution } from './map-export-utils';
import { drawMapAnnotations } from './png-map-annotations';

export const PNG_LONG_EDGES = [2048, 4096] as const;
export interface MapImageOptions {
  longEdge: typeof PNG_LONG_EDGES[number];
  legend: boolean;
}

export function mapImageDimensions(width: number, height: number, longEdge: number) {
  const ratio = longEdge / Math.max(1, width, height);
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)), ratio };
}

function checkBuffer(target: HTMLCanvasElement, width: number, height: number) {
  // MapLibre and WebGL round fractional backing-store sizes down.
  if (Math.abs(target.width - width) > 1 || Math.abs(target.height - height) > 1) {
    throw new Error(`This device could not render ${target.width} × ${target.height} pixels. Try the smaller image size.`);
  }
}

async function captureLayers(ctx: CanvasRenderingContext2D, deck: Deck, ratio: number) {
  const canvas = deck.getCanvas()!;
  const { useDevicePixels, onAfterRender } = deck.props;
  let timeout: number | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = window.setTimeout(() => reject(new Error('The map layers did not finish drawing. Try again.')), 5000);
      deck.setProps({ useDevicePixels: ratio, onAfterRender: frame => {
        onAfterRender(frame);
        try {
          checkBuffer(ctx.canvas, frame.gl.drawingBufferWidth, frame.gl.drawingBufferHeight);
          ctx.drawImage(canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
          resolve();
        } catch (error) { reject(error); }
      } });
      // React can defer this redraw. Read the buffer inside the render callback,
      // before the browser is free to clear it after compositing.
      deck.redraw('High-resolution PNG');
    });
  } finally {
    clearTimeout(timeout);
    deck.setProps({ useDevicePixels, onAfterRender });
    deck.redraw('Restore map resolution');
  }
}

async function waitForBasemap(map: Basemap, signal: AbortSignal) {
  if (map.loaded()) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      map.off('idle', ready);
      signal.removeEventListener('abort', cancel);
    };
    const ready = () => { cleanup(); resolve(); };
    const cancel = () => { cleanup(); reject(signal.reason); };
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('The basemap is still loading. Try again when its tiles are visible.'));
    }, 15000);
    map.on('idle', ready);
    signal.addEventListener('abort', cancel, { once: true });
    map.triggerRepaint();
  });
}

export function exportStudioMapPNG(
  deck: Deck | undefined, map: Basemap | undefined, scene: MapScene, options: MapImageOptions, signal: AbortSignal,
) {
  if (!map) throw new Error('The basemap is still loading. Try again in a moment.');
  return exportMapPNG(deck, scene, options, signal, async (ctx, _viewport, ratio) => {
    await waitForBasemap(map, signal);
    signal.throwIfAborted();
    const originalRatio = map.getPixelRatio();
    try {
      map.setPixelRatio(ratio);
      map.redraw();
      const base = map.getCanvas();
      checkBuffer(ctx.canvas, base.width, base.height);
      ctx.drawImage(base, 0, 0, ctx.canvas.width, ctx.canvas.height);
    } finally {
      // MapLibre 4 documents null as restoring automatic device pixel ratio.
      // @ts-expect-error Its public declaration only accepts number.
      map.setPixelRatio(originalRatio === window.devicePixelRatio ? null : originalRatio);
      map.redraw();
    }
    return captureAttribution(map).map(part => part.text).join('').trim();
  });
}

export async function exportMapPNG(
  deck: Deck | undefined, scene: MapScene, options: MapImageOptions, signal: AbortSignal,
  drawBasemap: (ctx: CanvasRenderingContext2D, viewport: Viewport, ratio: number) => Promise<string>,
) {
  const viewport = deck?.isInitialized ? deck.getViewports()[0] : undefined;
  if (!deck?.getCanvas() || !viewport?.width || !viewport.height) {
    throw new Error('The map is still loading. Try again in a moment.');
  }
  const { width, height, ratio } = mapImageDimensions(viewport.width, viewport.height, options.longEdge);
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const ctx = output.getContext('2d');
  if (!ctx) throw new Error('The browser could not create the image canvas.');

  try {
    // Capture the analysis frame first, even when playback or tile loading continues.
    // Render one WebGL buffer at export resolution at a time to limit GPU memory.
    await captureLayers(ctx, deck, ratio);
    signal.throwIfAborted();
    ctx.globalCompositeOperation = 'destination-over';
    const credit = await drawBasemap(ctx, viewport, ratio);
    signal.throwIfAborted();
    if (!viewport.equals(deck.getViewports()[0])) throw new Error('The map view changed during export. Please try again.');
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    const dark = scene.mapStyle === 'dark-matter';
    const style = getComputedStyle(document.documentElement);
    sky.addColorStop(0, dark ? '#030712' : style.getPropertyValue('--muted').trim() || '#f3f4f6');
    sky.addColorStop(1, dark ? '#374151' : style.getPropertyValue('--background').trim() || '#fff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    drawMapAnnotations(ctx, viewport, credit, scene, options.legend);
    const filename = `chronogeolab-map-${width}x${height}-${new Date().toISOString().slice(0, 10)}.png`;
    await exportMapAsImage(output, filename, 'png', signal);
  } finally {
    output.width = output.height = 0;
  }
}
