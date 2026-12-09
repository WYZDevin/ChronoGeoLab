import { WebMercatorViewport } from '@deck.gl/core';
import { expect, test, type Page } from '@playwright/test';
import type { PrismAnchorSlot } from '../src/interfaces/map-types';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };
const view = { longitude: -79.38, latitude: 43.65, zoom: 12, pitch: 50, bearing: 0 };
const points = [
  { lng: -79.395, lat: 43.655, alt: 120 },
  { lng: -79.366, lat: 43.648, alt: 560 },
  { lng: -79.366, lat: 43.648, alt: 80 },
];
const features = points.map(({ lng, lat, alt }, i) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: [lng, lat, alt] },
  properties: {
    longitude: lng, latitude: lat, _height: alt,
    _timestamp: Date.UTC(2025, 0, 15, 10, i * 15),
  },
}));

async function loadMap(page: Page) {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#edf1f5' } }],
  } }));
  await page.goto('/');
  await page.evaluate(({ features, view }) => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    dispatch({ type: 'map/setViewState', payload: view });
    const id = 'anchor-test-points';
    dispatch({ type: 'map/addDatasets', payload: [{
      id, label: 'GPS points', data: { type: 'FeatureCollection', features }, fieldSummary: [],
    }] });
    dispatch({ type: 'map/addLayers', payload: [{
      id: 'anchor-test-layer', datasetId: id, type: 'scatterplot', label: 'GPS points',
      color: [100, 100, 100], opacity: 1, isVisible: true,
      config: { radiusMinPixels: 8 },
    }] });
  }, { features, view });
  await expect(page.getByText('Layers (1)', { exact: true })).toBeVisible();
}

async function pickPoint(page: Page, index: number, slot: PrismAnchorSlot) {
  const canvas = page.locator('#deckgl-overlay');
  const currentView = await page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().map.viewState);
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Map canvas is unavailable');
  const { lng, lat, alt } = points[index];
  const [x, y] = new WebMercatorViewport({
    ...currentView, width: bounds.width, height: bounds.height,
  }).project([lng, lat, alt]);
  await page.mouse.move(bounds.x + x, bounds.y + y);
  await expect(page.getByText('Longitude', { exact: true })).toBeVisible();
  // Busy software WebGL can stall picking past deck.gl's tap timeout.
  const picked = marker(page, slot);
  await expect(async () => {
    if (!await picked.isVisible()) await page.mouse.click(bounds.x + x, bounds.y + y);
    await expect(picked).toBeVisible({ timeout: 1250 });
  }).toPass({ timeout: 6000 });
  return { x: bounds.x + x, y: bounds.y + y };
}

const marker = (page: Page, slot: PrismAnchorSlot) => page.getByRole('img', { name: `Anchor ${slot} on map` });
const clear = (page: Page, slot: PrismAnchorSlot) => page.getByRole('button', { name: `Clear anchor ${slot}` });

test('map picks show at their 3D position and a cleared slot can be replaced independently', async ({ page }) => {
  await loadMap(page);
  const a = await pickPoint(page, 0, 'A');
  const bounds = (await marker(page, 'A').boundingBox())!;
  expect(Math.abs(bounds.x + bounds.width / 2 - a.x)).toBeLessThan(2);
  expect(Math.abs(bounds.y + bounds.height / 2 - a.y)).toBeLessThan(2);
  await pickPoint(page, 1, 'B');

  const panel = page.getByRole('region', { name: 'Prism Anchors' });
  const build = panel.getByRole('button', { name: 'Build Space-Time Prism' });
  await expect(build).toBeVisible();
  await clear(page, 'A').click();
  await expect(marker(page, 'A')).toHaveCount(0);
  await expect(marker(page, 'B')).toBeVisible();
  await expect(build).toBeHidden();
  await pickPoint(page, 2, 'A');
  await expect(build).toBeVisible();

  await page.evaluate(() => (window as TestWindow).__REDUX_STORE__.dispatch({
    type: 'map/setViewState', payload: { pitch: 0 },
  }));
  await expect.poll(async () => {
    const [a, b] = await Promise.all([marker(page, 'A').boundingBox(), marker(page, 'B').boundingBox()]);
    return a && b ? Math.abs(a.x - b.x) : 0;
  }).toBeGreaterThanOrEqual(24);
  await clear(page, 'B').click();
  await expect(marker(page, 'A')).toBeVisible();
  await expect(marker(page, 'B')).toHaveCount(0);
  await clear(page, 'A').click();
  await expect(panel).toBeHidden();
});

test('Prism Explorer clears a single anchor and removes the result based on that pair', async ({ page }) => {
  await loadMap(page);
  await pickPoint(page, 0, 'A');
  await pickPoint(page, 1, 'B');
  await page.getByRole('button', { name: 'Build Space-Time Prism' }).click();
  await expect(page.getByText('Space-Time Prism Explorer')).toBeVisible();
  await expect(marker(page, 'A')).toBeVisible();
  await expect(marker(page, 'B')).toBeVisible();

  await page.route('**/api/v1/tools/space-time-prism/execute', route => route.fulfill({ json: {
    success: true,
    outputs: [{
      type: 'FeatureCollection',
      features: features.slice(0, 2).map((feature, index) => ({
        ...feature,
        properties: {
          ...feature.properties, z: points[index].alt,
          _dataset_type: 'prism-anchors', anchor_role: index === 0 ? 'start_anchor' : 'end_anchor',
        },
      })),
    }],
  } }));

  await page.getByRole('button', { name: 'Original', exact: true }).click();
  const build = page.getByRole('button', { name: 'Start Building' });
  await build.click();
  const result = page.getByText('Anchor Points (A/B)', { exact: true });
  await expect(result).toBeVisible();
  await clear(page, 'A').click();
  await expect(result).toHaveCount(0);
  await expect(marker(page, 'A')).toHaveCount(0);
  await expect(page.getByText('Click a point on the map to set Anchor A')).toBeVisible();
  await expect(build).toBeHidden();

  await page.evaluate(view => (window as TestWindow).__REDUX_STORE__.dispatch({
    type: 'map/setViewState', payload: view,
  }), view);
  await expect(marker(page, 'B')).toBeVisible();
  await pickPoint(page, 2, 'A');
  await expect(build).toBeVisible();
  await clear(page, 'B').click();
  await expect(marker(page, 'A')).toBeVisible();
  await expect(marker(page, 'B')).toHaveCount(0);
  await expect(page.getByText('Click a point on the map to set Anchor B')).toBeVisible();
  await page.getByRole('button', { name: 'Close explorer' }).click();
  await expect(marker(page, 'A')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Prism Anchors' })).toHaveCount(0);
});
