import { readFile } from 'node:fs/promises';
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

async function openWorkspace(page: Page) {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({ json: {
    version: 8, sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#edf1f5' } }],
  } }));
  await page.goto('/');
}

async function loadMap(page: Page) {
  await openWorkspace(page);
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
  await expect(page.getByRole('tooltip').getByRole('cell', { name: 'Longitude', exact: true })).toBeVisible();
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

test.describe('Standalone Space-Time Prism', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Toronto', viewport: { width: 1024, height: 768 } });

  test('budget previews use elapsed time across midnight and daylight saving changes', async ({ page }) => {
    await openWorkspace(page);
    await page.getByRole('button', { name: /^Space-Time Prism/ }).click();
    const start = page.getByLabel('Anchor A local time');
    const b = page.getByRole('group', { name: 'Anchor B', exact: true });
    const budget = b.getByLabel('Time budget (min)');
    const arrival = b.locator('time');
    await budget.fill('30');
    await start.fill('2025-06-17T23:45');
    await expect(arrival).toHaveAttribute('datetime', '2025-06-18T04:15:00.000Z');
    await expect(arrival).toContainText(/Jun 18, 2025.*00:15:00 EDT/);
    await start.fill('2025-03-09T01:45');
    await expect(arrival).toContainText(/03:15:00 EDT/);
    await start.fill('2025-11-02T01:45');
    await expect(arrival).toContainText(/01:15:00 EST/);
    await expect(budget).toHaveValue('30');
    await budget.clear();
    await expect(arrival).toHaveCount(0);
  });

  test('typed points build a prism without a trajectory and edits invalidate the result', async ({ page }) => {
    const requests: unknown[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/space-time-prism/execute')) {
        requests.push(request.postDataJSON());
      }
    });
    await openWorkspace(page);
    await page.getByLabel('Search tools').fill('STP');
    await page.getByRole('button', { name: /^Space-Time Prism/ }).click();
    await expect(page.getByText(/Local time \(America\/Toronto\)/)).toBeVisible();
    const build = page.getByRole('button', { name: 'Start Building' });
    const lat = page.getByLabel('Anchor A latitude');
    await lat.fill('91');
    await expect(lat).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Anchor A longitude').fill('-79.38');
    await page.getByLabel('Anchor A local time').fill('2025-06-17T09:00');
    await page.getByLabel('Anchor B latitude').fill('43.65');
    await page.getByLabel('Anchor B longitude').fill('-79.379');
    await expect(build).toBeHidden();
    await lat.fill('43.65');
    await expect(build).toBeDisabled();
    await expect(page.getByLabel('Anchor B local time')).toHaveCount(0);
    const budget = page.getByLabel('Time budget (min)');
    for (const value of ['0', '121']) {
      await budget.fill(value);
      await expect(budget).toHaveAttribute('aria-invalid', 'true');
      await expect(build).toBeDisabled();
    }
    await budget.fill('10');
    await expect(page.getByRole('group', { name: 'Anchor B', exact: true }).locator('time'))
      .toHaveAttribute('datetime', '2025-06-17T13:10:00.000Z');
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(marker(page, 'A')).toBeVisible();
    await expect(marker(page, 'B')).toBeVisible();
    await page.getByText('Road network and speed').click();
    await page.getByLabel('Road network GeoJSON').setInputFiles('../../python/examples/roads.geojson');
    await expect(page.getByText('roads.geojson', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(0);
    await build.click();
    const result = page.getByRole('region', { name: 'Prism result' });
    await expect(result).toBeVisible();
    expect(requests).toMatchObject([{
      data: { features: [] }, sourceDatasetIds: [],
      options: {
        _anchorA: { lat: 43.65, lng: -79.38, timestamp: Date.UTC(2025, 5, 17, 13, 0) },
        _anchorB: { lat: 43.65, lng: -79.379, timestamp: Date.UTC(2025, 5, 17, 13, 10) },
      },
    }]);
    await page.getByRole('button', { name: 'Edit anchor A' }).click();
    const replace = page.getByRole('button', { name: 'Pick anchor A on map' });
    await replace.click();
    await expect(result).toBeHidden();
    await replace.click();
    await expect(result).toBeVisible();
    await expect(page.getByRole('button', { name: 'Prism Up to Date' })).toBeDisabled();
    await budget.clear();
    await expect(result).toHaveCount(0);
    await expect(build).toBeDisabled();
    await budget.fill('15');
    await expect(build).toBeEnabled();
    await lat.clear();
    await expect(result).toHaveCount(0);
    await expect(marker(page, 'A')).toHaveCount(0);
    await expect(build).toBeHidden();
    await lat.fill('43.65');
    await expect(build).toBeEnabled();
    expect(requests).toHaveLength(1);
  });

  test('adaptive driving leaves the seed open, retries interruption and exports verified coverage', async ({ page }) => {
    const sample = JSON.parse(await readFile('../../python/examples/roads.geojson', 'utf8'));
    let attempts = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const boxes = [[-79.5,43.55,-79.25,43.75],[-79.7,43.55,-79.5,43.75]];
    await page.route('**/space-time-prism/execute', async route => {
      attempts++;
      const body = route.request().postDataJSON();
      expect(body.options).toMatchObject({ roadSearch: 'adaptive', speedMode: 'driving', speedAdjustment: 'off' });
      expect(body.researchArea).toBeUndefined();
      expect(body.options._anchorB.timestamp - body.options._anchorA.timestamp).toBe(7200000);
      expect(route.request().headers().accept).toBe('application/x-ndjson');
      const contentType = 'application/x-ndjson';
      const progress = JSON.stringify({ progress: {
        phase: 'loading', round: 2, areaKm2: 445, boxes: [boxes[0]], nextBox: boxes[1],
      } }) + '\n';
      if (attempts === 1) {
        await pending;
        await route.abort();
        return;
      }
      if (attempts === 2) {
        await route.fulfill({ contentType, body: progress });
        return;
      }
      // Use the actual downstream result format with offline roads and a two-round trace.
      const response = await route.fetch({
        headers: { accept: 'application/json' },
        postData: { ...body, options: { ...body.options, roadNetworkData: sample } },
      });
      const data = await response.json();
      for (const anchor of data.outputs.at(-1).features) Object.assign(anchor.properties, {
        road_search: 'adaptive', coverage_status: 'complete', coverage_rounds: 2,
        coverage_area_km2: 801.24, coverage_boxes: boxes,
      });
      await route.fulfill({ contentType, body: progress + JSON.stringify(data) + '\n' });
    });
    await openWorkspace(page);
    await page.getByRole('button', { name: /^Space-Time Prism/ }).click();
    for (const [slot, lon] of [['A', '-79.38'], ['B', '-79.379']]) {
      await page.getByLabel(`Anchor ${slot} latitude`).fill('43.65');
      await page.getByLabel(`Anchor ${slot} longitude`).fill(lon);
    }
    await page.getByLabel('Anchor A local time').fill('2025-06-17T09:00');
    await page.getByLabel('Time budget (min)').fill('120');
    await page.getByLabel('Travel mode').selectOption('driving');
    await expect(page.getByLabel('Road network coverage')).toHaveValue('adaptive');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const build = page.getByRole('button', { name: 'Start Building' });
    await build.click();
    await expect.poll(() => attempts).toBe(1);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    release();
    await expect(page.getByLabel('Time budget (min)')).toHaveValue('120');
    await expect(page.getByLabel('Anchor A latitude')).toHaveValue('43.65');
    await expect(page.getByLabel('Anchor B longitude')).toHaveValue('-79.379');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await build.click();
    await expect(page.getByRole('alert')).toContainText('Road search interrupted');
    await expect(page.getByLabel('Time budget (min)')).toHaveValue('120');
    await expect(page.getByRole('region', { name: 'Prism result' })).toHaveCount(0);
    await build.click();
    const result = page.getByRole('region', { name: 'Prism result' });
    await expect(result.getByText(/2 rounds · Coverage verified/)).toBeVisible();
    await expect(result.getByText('801.2 km²')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as TestWindow).__REDUX_STORE__
      .getState().prismExplorer.roadBoundary)).toBeNull();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export prism GeoJSON' }).click();
    const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    expect(file.settings.roadSearch).toBe('adaptive');
    expect(file.settings.roadMarginKm).toBeUndefined();
    expect(file.summary).toMatchObject({ coverage_boxes: boxes, coverage_status: 'complete', coverage_rounds: 2 });
  });

  test('two-hour driving lets users preview and adjust a temporary area and records the limit on export', async ({ page }) => {
    const sample = JSON.parse(await readFile('../../python/examples/roads.geojson', 'utf8'));
    const requests: { researchArea: GeoJSON.FeatureCollection; options: Record<string, unknown> }[] = [];
    await page.route('**/space-time-prism/execute', async route => {
      // Exercise the real API with offline roads in place of a live Overpass request.
      const body = route.request().postDataJSON();
      requests.push(body);
      await route.continue({ postData: JSON.stringify({
        ...body, options: { ...body.options, roadNetworkData: sample },
      }) });
    });
    await openWorkspace(page);
    await page.getByRole('button', { name: /^Space-Time Prism/ }).click();
    for (const [slot, lon] of [['A', '-79.38'], ['B', '-79.379']]) {
      await page.getByLabel(`Anchor ${slot} latitude`).fill('43.65');
      await page.getByLabel(`Anchor ${slot} longitude`).fill(lon);
    }
    await page.getByLabel('Anchor A local time').fill('2025-06-17T09:00');
    await page.getByLabel('Time budget (min)').fill('120');
    await page.getByLabel('Travel mode').selectOption('driving');
    const search = page.getByLabel('Road network coverage');
    const build = page.getByRole('button', { name: 'Start Building' });
    await expect(search).toHaveValue('adaptive');
    await expect(page.getByText('Adaptive road search')).toBeVisible();
    await page.getByRole('button', { name: 'Adjust', exact: true }).click();
    await expect(search).toBeFocused();
    await expect(search.locator('option')).toHaveCount(2);
    await search.selectOption('local');
    const margin = page.getByLabel('Margin on each side (km)');
    await margin.fill('80');
    await expect(build).toBeDisabled();
    await margin.fill('5');
    await page.getByRole('button', { name: 'Show area' }).click();
    await expect(marker(page, 'A')).toBeVisible();
    await expect(marker(page, 'B')).toBeVisible();
    const boundary = await page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().prismExplorer.roadBoundary);
    expect(boundary?.features[0].geometry.type).toBe('Polygon');
    expect(requests).toHaveLength(0);
    await build.click();
    const result = page.getByRole('region', { name: 'Prism result' });
    await expect(result.getByText('120 min')).toBeVisible();
    await expect(result.getByText('Local result')).toBeVisible();
    await expect(result.getByText(/Search limited to a 5 km margin/)).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0].researchArea).toEqual(boundary);
    expect(requests[0].options).toMatchObject({ speedMode: 'driving', speedAdjustment: 'off' });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export prism GeoJSON' }).click();
    const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    expect(file.settings.roadMarginKm).toBe(5);
    expect(file.settings.roadSearchBounds.split(',')).toHaveLength(4);
    expect(file.warnings.join(' ')).toContain('Routes outside this area may be missing');
    await page.getByRole('button', { name: 'Edit parameters' }).click();
    await page.getByText('Road network and speed').click();
    await page.getByLabel('Road network GeoJSON').setInputFiles('../../python/examples/roads.geojson');
    await expect(search).toBeHidden();
    await expect(result).toBeHidden();
    await page.getByRole('button', { name: 'Use OSM' }).click();
    await expect(search).toBeVisible();
    await page.evaluate(geojson => (window as TestWindow).__REDUX_STORE__.dispatch({
      type: 'researchArea/addResearchAreaSource', payload: { id: 'area', name: 'Study area', geojson, featureCount: 1 },
    }), boundary);
    await expect(search).toBeHidden();
    await page.getByRole('button', { name: 'Close explorer' }).click();
    await expect.poll(() => page.evaluate(() => {
      const { researchArea, prismExplorer } = (window as TestWindow).__REDUX_STORE__.getState();
      return [researchArea.sources.length, prismExplorer.roadBoundary];
    })).toEqual([1, null]);
  });

  test('ground picks and typed values can be mixed, replaced and swapped independently', async ({ page }) => {
    await openWorkspace(page);
    await page.getByRole('button', { name: 'Start Prism Explorer' }).click();
    const pickA = page.getByRole('button', { name: 'Pick anchor A on map' });
    const timeA = page.getByLabel('Anchor A local time');
    const lngA = page.getByLabel('Anchor A longitude');
    const lngB = page.getByLabel('Anchor B longitude');
    await timeA.fill('2025-06-17T09:00');
    const bounds = (await page.locator('#deckgl-overlay').boundingBox())!;
    const pick = async (offset: number) => {
      await expect(pickA).toHaveAttribute('aria-pressed', 'true');
      await expect(async () => {
        if (await pickA.getAttribute('aria-pressed') === 'true') {
          await page.mouse.click(bounds.x + bounds.width / 2 + offset, bounds.y + bounds.height / 2);
        }
        await expect(pickA).toHaveAttribute('aria-pressed', 'false', { timeout: 1200 });
      }).toPass({ timeout: 6000 });
    };
    await pick(0);
    await expect(marker(page, 'A')).toBeVisible();
    await expect(timeA).toHaveValue('2025-06-17T09:00');
    const first = await lngA.inputValue();
    await page.getByLabel('Anchor B latitude').fill('43.65');
    await lngB.fill('-79.379');
    const budget = page.getByLabel('Time budget (min)');
    await budget.fill('10');
    await pickA.click();
    await pick(-30);
    await expect(lngA).not.toHaveValue(first);
    await expect(timeA).toHaveValue('2025-06-17T09:00');
    await expect(lngB).toHaveValue('-79.379');
    await page.getByRole('button', { name: 'Swap' }).click();
    await expect(lngA).toHaveValue('-79.379');
    await expect(timeA).toHaveValue('2025-06-17T09:00');
    await expect(budget).toHaveValue('10');
    await page.getByRole('button', { name: 'New pair' }).click();
    await expect(timeA).toHaveValue('');
    await expect(budget).toHaveValue('');
    await expect(lngB).toHaveValue('');
    await expect(pickA).toHaveAttribute('aria-pressed', 'true');
  });

  test('opening the tool with one trajectory pick keeps its location and local time', async ({ page }) => {
    await loadMap(page);
    await pickPoint(page, 0, 'A');
    await page.getByRole('button', { name: /^Space-Time Prism/ }).click();
    await expect(page.getByRole('button', { name: 'Pick anchor B on map' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Edit anchor A' }).click();
    await expect(page.getByLabel('Anchor A latitude')).toHaveValue(String(points[0].lat));
    await expect(page.getByLabel('Anchor A local time')).toHaveValue('2025-01-15T05:00');
  });
});

test.describe('Prism anchor timestamps', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Toronto', viewport: { width: 1024, height: 768 } });

  test('the map and explorer show the complete local timestamp beside long anchor names', async ({ page }) => {
    await loadMap(page);
    const label = 'North station pedestrian entrance on the east side of the concourse';
    await page.evaluate(anchors => {
      for (const anchor of anchors) (window as TestWindow).__REDUX_STORE__.dispatch({ type: 'map/pushAnchor', payload: anchor });
    }, [
      { ...points[0], label, timestamp: Date.parse('2025-01-16T04:59:58.123Z') },
      { ...points[1], label: 'Office', timestamp: Date.parse('2025-01-16T05:04:05Z') },
    ]);
    const checkTimes = async () => {
      const row = page.getByRole('group', { name: 'Anchor A', exact: true });
      const name = row.getByText(label);
      await expect(name).toBeVisible();
      expect(await name.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      const time = row.locator('time');
      await expect(time).toHaveAttribute('datetime', '2025-01-16T04:59:58.123Z');
      await expect(time).toContainText(/Jan 15, 2025.*23:59:58\.123 EST/);
      await expect(page.getByRole('group', { name: 'Anchor B', exact: true }).locator('time'))
        .toContainText(/Jan 16, 2025.*00:04:05 EST/);
      expect(await row.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const clear = element.querySelector('button')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element.querySelector('time')!);
        return Array.from(range.getClientRects()).every(rect =>
          rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= clear.bottom && rect.bottom <= bounds.bottom);
      })).toBe(true);
    };
    await checkTimes();
    await page.getByRole('button', { name: 'Build Space-Time Prism' }).click();
    await expect(page.getByText('Space-Time Prism Explorer')).toBeVisible();
    await checkTimes();
    const budget = page.getByLabel('Time budget (min)');
    expect(Number(await budget.inputValue())).toBeCloseTo(246877 / 60000, 6);
    await budget.fill('10');
    await expect(page.getByRole('group', { name: 'Anchor B', exact: true }).locator('time'))
      .toHaveAttribute('datetime', '2025-01-16T05:09:58.123Z');
  });
});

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

  const road = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: { highway: 'residential' },
    geometry: { type: 'LineString', coordinates: points.slice(0, 2).map(p => [p.lng, p.lat]) },
  }] };
  await page.getByLabel('Travel mode').selectOption('driving');
  await page.getByText('Road network and speed').click();
  await page.getByLabel('Road network GeoJSON').setInputFiles({
    name: 'anchor-road.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(road)),
  });

  const build = page.getByRole('button', { name: 'Start Building' });
  await build.click();
  const result = page.getByRole('region', { name: 'Prism result' });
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
