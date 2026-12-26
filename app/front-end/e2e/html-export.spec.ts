import { expect, test } from '@playwright/test';
import { WebMercatorViewport } from '@deck.gl/core';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import type store from '../src/stores/store';
import type { MapSnapshot } from '../src/html-map/snapshot';

const camera = { longitude: -79.38, latitude: 43.65, zoom: 13, pitch: 50, bearing: 24 };
const landmark = [camera.longitude - .006, camera.latitude + .006];
const textValue = 'River </script> & <em>河岸</em>';

test('the downloaded HTML opens offline with the saved map, layer styles and full feature data', async ({ page, browser }, testInfo) => {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: { reference: { type: 'geojson', data: {
      type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: landmark },
    } } }, layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': '#dbeaf6' } },
      { id: 'landmark', type: 'circle', source: 'reference', paint: { 'circle-color': '#332277', 'circle-radius': 8 } },
    ],
  } }));
  await page.goto('/');
  const exportButton = page.getByRole('button', { name: 'Export HTML' });
  await expect(exportButton).toBeDisabled();
  await page.evaluate(({ longitude: x, latitude: y }) => {
    const { dispatch } = (window as Window & { __REDUX_STORE__: typeof store }).__REDUX_STORE__;
    dispatch({ type: 'researchArea/addResearchAreaSource', payload: {
      id: 'boundary', name: 'Boundary', geojson: { type: 'FeatureCollection', features: [{
        type: 'Feature', properties: { district: 'West bank' }, geometry: { type: 'Polygon', coordinates: [[
          [x - .013, y - .002], [x - .009, y - .002], [x - .009, y + .002], [x - .013, y + .002], [x - .013, y - .002],
        ]] },
      }] },
    } });
    dispatch({ type: 'researchArea/setResearchAreaVisible', payload: false });
  }, camera);
  await page.waitForFunction(() =>
    (window as Window & { __REDUX_STORE__: typeof store }).__REDUX_STORE__.getState().map.viewState.transitionDuration === 600);
  await page.evaluate(({ camera, textValue }) => {
    const { dispatch } = (window as Window & { __REDUX_STORE__: typeof store }).__REDUX_STORE__;
    const places = Array.from({ length: 26 }, (_, i) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [camera.longitude + (i ? .018 + i / 10000 : 0), camera.latitude, 0] },
      properties: { name: i === 0 ? textValue : 'Place ' + (i + 1), count: 0, closed: false },
    }));
    const road = { source: [camera.longitude - .004, camera.latitude, 0], target: [camera.longitude + .004, camera.latitude, 0],
      properties: { name: 'Route 17', _time_order: .6, _user_id: 'Walker 7', _original_timestamp_ms: 0, _elapsed_ms: 3600000 } };
    const datasets = [
      { id: 'Places', features: places },
      { id: 'Roads', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: [road.source, road.target] },
        properties: road.properties }] },
      { id: 'Unmapped source', features: places },
    ].map(({ id, features }) => ({ id, label: id, fieldSummary: [], data: { type: 'FeatureCollection', features } }));
    const layers = [
      { id: 'Places', label: 'Places', type: 'scatterplot', datasetId: 'Places', isVisible: true,
        opacity: 0.85, color: [180, 30, 45], config: { radius: 60 } },
      { id: 'Roads', label: 'Roads', type: 'line', datasetId: 'Roads', isVisible: false,
        opacity: 1, color: [30, 100, 175], config: { segmentData: [road] } },
    ];
    dispatch({ type: 'map/replaceMapGroup', payload: { datasets, layers, removeIds: [], view: camera } });
    dispatch({ type: 'map/setAnimationProgress', payload: 0.6 });
    dispatch({ type: 'map/setAnimationMode', payload: 'window' });
    dispatch({ type: 'map/pushAnchor', payload: {
      lng: camera.longitude + 0.002, lat: camera.latitude, alt: 0, label: 'Station', timestamp: 0,
    } });
    dispatch({ type: 'pin/addPin', payload: {
      id: 'pin-1', lng: camera.longitude + .01, lat: camera.latitude - .002, alt: 0, label: 'Survey pin',
    } });
  }, { camera, textValue });
  await expect(page.getByRole('img', { name: 'Anchor A on map' })).toBeVisible();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.html$/);
  const filename = testInfo.outputPath('map.html');
  await file.saveAs(filename);
  const offline = await browser.newContext({ offline: true, viewport: { width: 1280, height: 900 } });
  try {
    const reader = await offline.newPage();
    const errors: string[] = [];
    const requests: string[] = [];
    reader.on('pageerror', error => errors.push(error.message));
    reader.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
    await reader.goto(pathToFileURL(filename).href);
    await expect(reader.getByRole('cell', { name: textValue, exact: true })).toBeVisible();
    await expect(reader.getByRole('link', { name: 'MapLibre' })).toHaveAttribute('href', /^https:\/\/maplibre.org\/?$/);
    const snapshot: MapSnapshot = await reader.locator('#map-data').evaluate(el => JSON.parse(el.textContent!));
    expect(snapshot.viewState).toEqual(camera);
    expect(snapshot).toMatchObject({ progress: 0.6, mode: 'window' });
    expect(Object.keys(snapshot.datasets)).toEqual(['Places', 'Roads']);
    expect(snapshot.layers[0]).toMatchObject({ color: [180, 30, 45], opacity: 0.85 });
    const pixel = await reader.locator('#saved-basemap').evaluate(async el => {
      const image = el as HTMLImageElement;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(image, 0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    });
    expect(pixel).toEqual([219, 234, 246, 255]);
    // Check the rendered composition as well as the embedded PNG. This point
    // is clear of markers and navigation in the saved frame.
    const bounds = (await reader.getByRole('region', { name: 'Map', exact: true }).boundingBox())!;
    const sample = await reader.screenshot({ clip: {
      x: Math.round(bounds.x + bounds.width / 2 - 35), y: Math.round(bounds.y + bounds.height / 2 + 45),
      width: 1, height: 1,
    } });
    const visiblePixel = await reader.evaluate(async src => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + src;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    }, sample.toString('base64'));
    expect(visiblePixel).toEqual(pixel);
    await reader.getByRole('button', { name: 'Next' }).click();
    await expect(reader.getByRole('cell', { name: 'Place 26' })).toBeVisible();
    await reader.getByLabel('Dataset').selectOption({ label: 'Roads' });
    await expect(reader.getByText('1–1 of 1 features')).toBeVisible();
    const legend = reader.getByRole('region', { name: 'Map legend' });
    const checkbox = (name: string) => legend.getByRole('checkbox', { name, exact: true });
    await expect(legend.getByRole('button', { name: 'Legend' })).toHaveAttribute('aria-expanded', 'true');
    const viewport = new WebMercatorViewport({ ...camera, width: bounds.width, height: bounds.height });
    const pointAt = async (longitude: number, latitude: number) => {
      const [x, y] = viewport.project([longitude, latitude]);
      await reader.mouse.move(bounds.x + x, bounds.y + y);
    };
    const tooltip = reader.getByRole('tooltip');
    await pointAt(camera.longitude, camera.latitude);
    await expect(tooltip.getByRole('table', { name: 'Places' })).toBeVisible();
    await expect(tooltip.getByRole('cell', { name: textValue, exact: true })).toBeVisible();
    await expect(tooltip.getByRole('row', { name: 'Count 0' })).toBeVisible();
    await expect(tooltip.getByRole('row', { name: 'Closed No' })).toBeVisible();
    await checkbox('Places').uncheck();
    await pointAt(camera.longitude, camera.latitude);
    await expect(tooltip).toHaveCount(0);
    const roads = checkbox('Roads');
    await expect(roads).not.toBeChecked();
    await roads.check();
    await pointAt(camera.longitude, camera.latitude);
    await expect(tooltip.getByRole('cell', { name: 'Route 17' })).toBeVisible();
    await expect(tooltip.getByRole('cell', { name: 'Walker 7' })).toBeVisible();
    await expect(tooltip.getByRole('cell', { name: '1970-01-01T00:00:00.000Z' })).toBeVisible();
    await expect(tooltip.getByRole('cell', { name: 'Day 1, 01:00:00 UTC' })).toBeVisible();
    await expect(tooltip).not.toContainText('Time Order');
    await pointAt(camera.longitude, camera.latitude + .01);
    await expect(tooltip).toHaveCount(0);
    await expect(checkbox('Research area')).not.toBeChecked();
    await checkbox('Research area').check();
    await pointAt(camera.longitude - .011, camera.latitude);
    await expect(tooltip.getByRole('cell', { name: 'West bank' })).toBeVisible();
    await checkbox('Research area').uncheck();
    await pointAt(camera.longitude + .01, camera.latitude - .002);
    await expect(tooltip.getByRole('cell', { name: 'Survey pin' })).toBeVisible();
    await checkbox('Pins').uncheck();
    await pointAt(camera.longitude + .01, camera.latitude - .002);
    await expect(tooltip).toHaveCount(0);
    const anchor = reader.getByRole('img', { name: 'Anchor A on map' });
    await anchor.hover();
    await expect(tooltip.getByRole('cell', { name: 'Station' })).toBeVisible();
    await checkbox('Anchors').uncheck();
    await expect(anchor).toHaveCount(0);
    await checkbox('Anchors').check();
    const background = reader.getByRole('region', { name: 'Map', exact: true }).locator('img[alt=""]');
    await checkbox('Basemap').uncheck();
    await expect(background).toHaveCount(0);
    await checkbox('Basemap').check();
    await expect(background).toBeVisible();
    await legend.getByRole('button', { name: 'Legend' }).click();
    await expect(roads).toHaveCount(0);
    await reader.getByRole('button', { name: 'Zoom in' }).click();

    // The bitmap and a ground-level map marker must move together even at a
    // different viewport size, bearing and pitch from a north-up map.
    const saved = new WebMercatorViewport({ ...camera, width: snapshot.width, height: snapshot.height });
    const [x, y] = saved.project([camera.longitude + 0.002, camera.latitude]);
    await expect.poll(() => reader.getByRole('region', { name: 'Map', exact: true }).evaluate((region, [x, y]) => {
      const image = region.querySelector('img[alt=""]');
      const marker = region.querySelector('[aria-label="Anchor A on map"]');
      if (!image || !marker) return Infinity;
      const point = new DOMPoint(x, y).matrixTransform(new DOMMatrix(getComputedStyle(image).transform));
      const bounds = region.getBoundingClientRect(), label = marker.getBoundingClientRect();
      return Math.hypot(bounds.left + point.x / point.w - label.left - label.width / 2,
        bounds.top + point.y / point.w - label.top - label.height / 2);
    }, [x, y])).toBeLessThan(1);
    // Print the reader's new view and visibility settings. A landmark baked
    // into the offline basemap must remain registered through perspective.
    await reader.getByRole('button', { name: 'Export PNG', exact: true }).click();
    const print = reader.getByRole('dialog', { name: 'Export high-resolution PNG' });
    await print.getByLabel('Image dimensions').selectOption('2048');
    const imageDownload = reader.waitForEvent('download');
    await print.getByRole('button', { name: 'Download PNG' }).click();
    const png = await readFile((await (await imageDownload).path())!);
    await expect(print).toHaveCount(0);
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    expect(Math.max(width, height)).toBe(2048);
    const zoomed = new WebMercatorViewport({ ...camera, zoom: camera.zoom + 1, width: bounds.width, height: bounds.height });
    const points = [landmark, [camera.longitude + .01, camera.latitude - .002]].map(p => {
      const [x, y] = zoomed.project(p);
      return [Math.round(x * width / bounds.width), Math.round(y * height / bounds.height)];
    });
    const printed = await reader.evaluate(async ({ src, points }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + src;
      await img.decode();
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      return points.map(([x, y]) => {
        ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      });
    }, { src: png.toString('base64'), points });
    expect(printed).toEqual([[51, 34, 119, 255], pixel]); // The pin at the second location was hidden.
    await reader.getByRole('button', { name: 'Reset view' }).click();
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);

    const flat = await offline.newPage();
    await flat.addInitScript(() => {
      Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined });
    });
    await flat.goto(pathToFileURL(filename).href);
    await expect(flat.getByRole('img', { name: 'Saved map view' })).toBeVisible();
    await expect(flat.getByRole('checkbox', { name: 'Places' })).toBeDisabled();
    await expect(flat.getByRole('cell', { name: textValue })).toBeVisible();
    const hasGeometry = await flat.locator('#saved-overlay').evaluate(async el => {
      const image = el as HTMLImageElement;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(image, 0, 0, 200, 150);
      return ctx.getImageData(0, 0, 200, 150).data.some((value, i) => i % 4 === 3 && value > 0);
    });
    expect(hasGeometry).toBe(true);
  } finally {
    await offline.close();
  }
});
