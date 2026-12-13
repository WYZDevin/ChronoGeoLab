import { readFile } from 'node:fs/promises';
import { WebMercatorViewport } from '@deck.gl/core';
import { expect, test, type Page } from '@playwright/test';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };
const a = [-80.01537720071302, 43.34861697720442];
const junction = [-80.0129098335884, 43.34859570752145];
const b = [-80.01044246916055, 43.348574384619035];
const end = [-80.0128368709088, 43.35309730625806];
const roads = {
  type: 'FeatureCollection',
  features: [[a, junction, b], [junction, end]].map(coordinates => ({
    type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { highway: 'residential' },
  })),
};

async function exportResult(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export prism GeoJSON' }).click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
}

test('Classic and both road models share anchors and export full time windows', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error' && msg.text().includes('deck:')) errors.push(msg.text()); });
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#edf1f5' } }],
  } }));
  await page.goto('/');
  await page.evaluate(([a, b]) => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    for (const [i, [lng, lat]] of [a, b].entries()) {
      dispatch({ type: 'map/pushAnchor', payload: {
        lng, lat, timestamp: Date.UTC(2025, 0, 15, 10, i * 10), alt: i * 350, label: i ? 'Office' : 'Home',
      } });
    }
  }, [a, b]);
  await page.getByRole('button', { name: 'Build Space-Time Prism' }).click();
  await expect(page.getByRole('button', { name: 'Classic', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Maximum speed').selectOption('custom');
  await page.getByLabel('Custom speed (km/h)').fill('3.6');
  await page.getByLabel('Time slices', { exact: true }).fill('7');
  const build = page.getByRole('button', { name: 'Start Building' });
  await build.click();
  const panel = page.getByRole('region', { name: 'Prism result' });
  await expect(panel.getByText('Classic prism', { exact: true })).toBeVisible();
  const anchors = panel.getByLabel('Anchor Points (A/B)');
  const marker = page.getByRole('img', { name: 'Anchor A on map' });
  await anchors.uncheck();
  await expect(marker).toHaveCount(0);
  await anchors.check();
  await expect(marker).toBeVisible();
  await panel.getByLabel('Forward cone').check();
  await panel.getByLabel('Backward cone').check();
  await panel.getByLabel('Focused 3D view').check();
  await panel.getByLabel('Display').selectOption('slices');
  await panel.getByLabel('Display').selectOption('single');
  await panel.getByRole('button', { name: 'Play slices' }).click();
  await expect(panel.getByLabel('Slice time')).toHaveValue('4');
  await panel.getByRole('button', { name: 'Pause slices' }).click();
  const classic = await exportResult(page);
  expect(classic.summary.prism_model).toBe('classic');
  expect(classic.summary.area_m2).toBeGreaterThan(210000);
  expect(classic.features.filter((f: GeoJSON.Feature) => f.properties?._dataset_type === 'classic-slices')).toHaveLength(7);
  await page.getByRole('button', { name: 'Network-based', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel('Custom speed (km/h)')).toHaveValue('3.6');
  await page.getByText('Road network', { exact: true }).click();
  await page.getByLabel('Road network GeoJSON').setInputFiles({
    name: 'junction.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(roads)),
  });
  await expect(page.getByText('junction.geojson', { exact: true })).toBeVisible();
  await page.getByLabel('Min. activity (min)').fill('2');
  await build.click();
  await expect(panel.getByText('Network-based prism', { exact: true })).toBeVisible();
  await expect(panel.getByText('0.44 km')).toBeVisible();
  await anchors.uncheck();
  await expect(marker).toHaveCount(0);
  await anchors.check();
  await expect(marker).toBeVisible();
  await panel.getByLabel('Display').selectOption('single');
  const network = await exportResult(page);
  expect(network.summary.network_length_m).toBeCloseTo(440, 5);
  expect(network.summary.shortest_path_sec).toBeCloseTo(400, 5);
  expect(network.features.find((f: GeoJSON.Feature) => f.properties?.edge_id === 2).properties.latest_end_sec).toBeCloseTo(360, 5);
  expect(network.features.filter((f: GeoJSON.Feature) => f.properties?._dataset_type === 'network-slices')).toHaveLength(7);
  await panel.getByRole('checkbox', { name: 'Network-based STP', exact: true }).uncheck();
  const road = network.features.find((f: GeoJSON.Feature) => f.properties?.edge_id === 0);
  const [first, last] = road.geometry.coordinates;
  const canvas = (await page.locator('#deckgl-overlay').boundingBox())!;
  const view = await page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().map.viewState);
  const [x, y] = new WebMercatorViewport({ ...view, width: canvas.width, height: canvas.height })
    .project([(first[0] + last[0]) / 2, (first[1] + last[1]) / 2, 0]);
  const tooltip = page.getByRole('tooltip').filter({ has: page.getByRole('table', { name: /Road segment 0\b/ }) });
  await expect(async () => {
    await page.mouse.move(canvas.x + x + 8, canvas.y + y + 8);
    await page.mouse.move(canvas.x + x, canvas.y + y);
    await expect(tooltip).toBeVisible({ timeout: 1200 });
  }).toPass({ timeout: 6000 });
  for (const [label, suffix] of [['First', 'start'], ['Last', 'end']]) {
    const row = tooltip.getByRole('row', { name: new RegExp('^' + label) });
    for (const [i, field] of ['earliest', 'latest'].entries()) {
      const ms = Date.UTC(2025, 0, 15, 10) + road.properties[`${field}_${suffix}_sec`] * 1000;
      await expect(row.locator('time').nth(i)).toHaveAttribute('datetime', new Date(Math.round(ms)).toISOString());
    }
    await expect(row.getByRole('cell', { name: road.properties[`dwell_${suffix}_sec`].toFixed(2) + ' s', exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Network + Hull', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('summary').filter({ hasText: 'junction.geojson' })).toBeVisible();
  await expect(page.getByLabel('Min. activity (min)')).toHaveValue('2');
  await build.click();
  await expect(panel.getByRole('heading', { name: 'Network + Hull prism' })).toBeVisible();
  await expect(panel.getByText('0.44 km')).toBeVisible();
  await expect(panel.getByText('Access time')).toHaveCount(0);
  const envelope = panel.getByLabel('3D convex hull');
  await expect(envelope).toBeChecked();
  await anchors.uncheck();
  await expect(marker).toHaveCount(0);
  await anchors.check();
  await expect(marker).toBeVisible();
  await panel.getByLabel('Focused 3D view').check();
  await panel.getByLabel('Display').selectOption('single');
  await panel.getByRole('button', { name: 'Play slices' }).click();
  await expect(panel.getByLabel('Slice time')).toHaveValue('4');
  await panel.getByRole('button', { name: 'Pause slices' }).click();
  await envelope.uncheck();
  await expect(panel.getByLabel('Reachable roads (3D)')).toBeChecked();
  const combined = await exportResult(page);
  expect(combined.summary.prism_model).toBe('network-hull');
  expect(combined.summary.access_sec).toBe(0);
  expect(combined.settings.roadSource).toBe('junction.geojson');
  expect(combined.features.every((f: GeoJSON.Feature) => f.geometry.type !== 'Polygon')).toBe(true);
  expect(combined.features.filter((f: GeoJSON.Feature) => f.properties?._dataset_type === 'network-pna'))
    .toEqual(network.features.filter((f: GeoJSON.Feature) => f.properties?._dataset_type === 'network-pna'));
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText('Min Activity Time A: 5 min')).toBeVisible();
  await page.getByRole('button', { name: 'Close explorer' }).click();
  await expect(marker).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('driving road detail changes the map without rebuilding or losing the side road in export', async ({ page }) => {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: {}, layers: [],
  } }));
  let builds = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/space-time-prism/execute')) builds++;
  });
  await page.goto('/');
  await page.evaluate(([a, b]) => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    [a, b].forEach(([lng, lat], i) => dispatch({ type: 'map/pushAnchor', payload: {
      lng, lat, timestamp: Date.UTC(2025, 0, 15, 10, 30 * i), alt: i * 350, label: i ? 'Office' : 'Home',
    } }));
  }, [a, b]);
  await page.getByRole('button', { name: 'Build Space-Time Prism' }).click();
  await page.getByRole('button', { name: 'Network + Hull', exact: true }).click();
  await page.getByLabel('Travel mode').selectOption('driving');
  const tagged = { ...roads, features: roads.features.map((f, i) => ({
    ...f, properties: { highway: i ? 'service' : 'primary' },
  })) };
  await page.getByText('Road network and speed').click();
  await page.getByLabel('Road network GeoJSON').setInputFiles({
    name: 'drive.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(tagged)),
  });
  await page.getByRole('button', { name: 'Start Building' }).click();
  const panel = page.getByRole('region', { name: 'Prism result' });
  const detail = panel.getByLabel('Road detail');
  await expect(detail).toHaveValue('auto');
  await panel.getByLabel('Display').selectOption('single');
  await detail.selectOption('main');
  const notice = page.getByText(/Showing 2 of 3 road segments/);
  await expect(notice).toBeVisible();
  const exported = await exportResult(page);
  expect(exported.summary.network_length_m).toBeCloseTo(900, 4);
  expect(exported.features.some((f: GeoJSON.Feature) => f.properties?.edge_id === 2)).toBe(true);
  await detail.selectOption('all');
  await expect(notice).toHaveCount(0);
  expect(builds).toBe(1);
});

test('untimed picks require local times and an infeasible rebuild clears the old result', async ({ page }) => {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: {}, layers: [],
  } }));
  await page.goto('/');
  await page.evaluate(([first, second]) => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    for (const [i, [lng, lat]] of [first, second].entries()) {
      dispatch({ type: 'prismExplorer/setAnchor' + (i ? 'B' : 'A'), payload: {
        lng, lat, timestamp: 0, alt: 0, label: i ? 'Earlier' : 'Later',
      } });
    }
  }, [a, b]);
  const build = page.getByRole('button', { name: 'Start Building' });
  await expect(build).toBeDisabled();
  await page.getByLabel('Anchor A local time').fill('2025-06-01T10:10');
  await page.getByLabel('Anchor B local time').fill('2025-06-01T10:00');
  const slices = page.getByLabel('Time slices', { exact: true });
  await slices.fill('');
  await build.click();
  await expect(slices).toBeFocused();
  await expect(slices).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('region', { name: 'Prism result' })).toHaveCount(0);
  await slices.fill('10');
  await build.click();
  await expect(page.getByRole('region', { name: 'Prism result' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Anchor A', exact: true })).toContainText('Earlier');
  await page.getByRole('button', { name: 'Edit parameters' }).click();
  await page.getByLabel('Min. activity (min)').fill('9');
  await page.getByRole('button', { name: 'Rebuild Prism' }).click();
  await expect(page.getByRole('alert')).toContainText('Classic prism infeasible');
  await expect(page.getByRole('region', { name: 'Prism result' })).toHaveCount(0);
  await expect(page.getByText('Ground projection · PPA')).toHaveCount(0);
  await expect(build).toBeEnabled();
});
