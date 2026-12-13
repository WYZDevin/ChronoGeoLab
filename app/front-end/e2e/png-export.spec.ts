import { expect, test } from '@playwright/test';
import { WebMercatorViewport } from '@deck.gl/core';
import { readFile } from 'node:fs/promises';
import type store from '../src/stores/store';

const camera = { longitude: -79.38, latitude: 43.65, zoom: 13, pitch: 45, bearing: 24 };
const basePoint = [camera.longitude - .009, camera.latitude];
const hiddenPoint = [camera.longitude + .009, camera.latitude];
const anchorPoint = [camera.longitude, camera.latitude + .007, 40];
type TestWindow = Window & {
  __REDUX_STORE__: typeof store;
  pngDraws: { source: string; width: number; height: number }[];
  pngLabels: string[];
  failBaseCopy: boolean;
};

test.use({ deviceScaleFactor: 1.5 });

test('PNG export redraws both renderers at the chosen resolution and restores the map after success and failure', async ({ page }) => {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: { landmark: { type: 'geojson', data: {
      type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: basePoint },
    } } },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': '#cfe2ef' } },
      { id: 'landmark', type: 'circle', source: 'landmark', paint: { 'circle-color': '#20334a', 'circle-radius': 6 } },
    ],
  } }));
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Export PNG', exact: true });
  await expect(button).toBeDisabled();
  await page.evaluate(({ camera, hiddenPoint, anchorPoint }) => {
    const w = window as TestWindow;
    const { dispatch } = w.__REDUX_STORE__;
    const datasets = ['Places', 'Hidden'].map((id, i) => ({
      id, label: id, fieldSummary: [], data: { type: 'FeatureCollection', features: [{
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: i ? hiddenPoint : [camera.longitude, camera.latitude] },
      }] },
    }));
    const layers = datasets.map(({ id }, i) => ({
      id, label: id, type: 'scatterplot', datasetId: id, isVisible: !i, opacity: 1,
      color: i ? [1, 255, 1] : [210, 55, 40], config: { radius: 70 },
    }));
    dispatch({ type: 'map/replaceMapGroup', payload: { datasets, layers, removeIds: [], view: camera } });
    dispatch({ type: 'map/pushAnchor', payload: {
      lng: anchorPoint[0], lat: anchorPoint[1], alt: anchorPoint[2], label: 'Station', timestamp: 0,
    } });
    w.pngDraws = [];
    w.pngLabels = [];
    // Record the native sizes at composition time to catch accidental screenshot upscaling.
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args: Parameters<typeof drawImage>) {
      const source = args[0];
      if (source instanceof HTMLCanvasElement && (source.id === 'deckgl-overlay' || source.matches('.maplibregl-canvas'))) {
        w.pngDraws.push({ source: source.id || 'base', width: source.width, height: source.height });
        if (w.failBaseCopy && source.matches('.maplibregl-canvas')) throw new Error('Image copy interrupted');
      }
      return drawImage.apply(this, args);
    };
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (Math.max(this.canvas.width, this.canvas.height) >= 2048) w.pngLabels.push(args[0]);
      return fillText.apply(this, args);
    };
  }, { camera, hiddenPoint, anchorPoint });
  await expect(page.getByRole('img', { name: 'Anchor A on map' })).toBeVisible();
  const rect = (await page.locator('#deckgl-overlay').boundingBox())!;
  const canvasSizes = () => page.locator('#deckgl-overlay, canvas.maplibregl-canvas').evaluateAll(els =>
    els.map(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height]));
  const original = await canvasSizes();
  const dialog = page.getByRole('dialog', { name: 'Export high-resolution PNG' });
  const save = dialog.getByRole('button', { name: 'Download PNG' });

  await button.click();
  await expect(dialog.getByLabel('Image dimensions')).toHaveValue('4096');
  await page.evaluate(() => { (window as TestWindow).failBaseCopy = true; });
  await save.click();
  await expect(dialog.getByRole('alert')).toHaveText('Image copy interrupted', { timeout: 20000 });
  expect(await canvasSizes()).toEqual(original);
  await page.evaluate(() => { (window as TestWindow).failBaseCopy = false; });

  for (const longEdge of [4096, 2048]) {
    const ratio = longEdge / Math.max(rect.width, rect.height);
    const width = Math.round(rect.width * ratio), height = Math.round(rect.height * ratio);
    if (longEdge === 2048) {
      await button.click();
      await dialog.getByLabel('Image dimensions').selectOption('2048');
      await dialog.getByLabel('Include legend').uncheck();
    }
    await page.evaluate(() => { (window as TestWindow).pngDraws = []; (window as TestWindow).pngLabels = []; });
    const download = page.waitForEvent('download');
    await save.click();
    const file = await download;
    await expect(dialog).toHaveCount(0);
    expect(file.suggestedFilename()).toContain(`-${width}x${height}-`);
    const png = await readFile((await file.path())!);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
    expect(await canvasSizes()).toEqual(original);
    const { draws, labels, view } = await page.evaluate(() => {
      const w = window as TestWindow;
      return { draws: w.pngDraws, labels: w.pngLabels, view: w.__REDUX_STORE__.getState().map.viewState };
    });
    expect(view).toMatchObject(camera);
    expect(draws.map(draw => draw.source).sort()).toEqual(['base', 'deckgl-overlay']);
    for (const draw of draws) {
      expect(Math.abs(draw.width - width)).toBeLessThanOrEqual(1);
      expect(Math.abs(draw.height - height)).toBeLessThanOrEqual(1);
    }
    expect(labels.some(s => s.includes('MapLibre'))).toBe(true);
    expect(labels.some(s => /\d.*\bm\b/.test(s))).toBe(true);
    expect(labels.includes('Places')).toBe(longEdge === 4096);
    expect(labels).not.toContain('Hidden');
    const viewport = new WebMercatorViewport({ ...camera, width: rect.width, height: rect.height });
    const points = [[camera.longitude, camera.latitude], basePoint, hiddenPoint, anchorPoint].map((p, i) => {
      const [x, y] = viewport.project(p);
      return [Math.round((x + (i === 3 ? 7 : 0)) * width / rect.width), Math.round(y * height / rect.height)];
    });
    const pixels = await page.evaluate(async ({ data, points }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      return points.map(([x, y]) => {
        ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      });
    }, { data: png.toString('base64'), points });
    expect(pixels).toEqual([[210, 55, 40, 255], [32, 51, 74, 255], [207, 226, 239, 255], [185, 28, 28, 255]]);
  }
});

test('a pending basemap can finish loading after a cancelled PNG export and be exported again', async ({ page }) => {
  let releaseStyle!: () => void;
  const styleReady = new Promise<void>(resolve => { releaseStyle = resolve; });
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', async route => {
    await styleReady;
    await route.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'paper', type: 'background' }] } });
  });
  const files: string[] = [];
  page.on('download', download => files.push(download.suggestedFilename()));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window as TestWindow).__REDUX_STORE__);
  await page.evaluate(() => {
    const store = (window as TestWindow).__REDUX_STORE__;
    const { longitude, latitude } = store.getState().map.viewState;
    store.dispatch({ type: 'map/pushAnchor', payload: { lng: longitude, lat: latitude, alt: 0, label: 'Station', timestamp: 0 } });
  });
  await expect(page.getByRole('img', { name: 'Anchor A on map' })).toBeVisible();
  const open = page.getByRole('button', { name: 'Export PNG', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Export high-resolution PNG' });
  await open.click();
  await dialog.getByLabel('Image dimensions').selectOption('2048');
  await dialog.getByRole('button', { name: 'Download PNG' }).click();
  await expect(dialog.getByRole('button', { name: 'Exporting…' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(open).toBeEnabled();
  await open.click();
  const finished = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download PNG' }).click();
  releaseStyle();
  await finished;
  await expect(dialog).toHaveCount(0);
  expect(files).toHaveLength(1);
});
