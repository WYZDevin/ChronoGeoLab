import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };

test.beforeEach(async ({ page }) => {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
});

async function expectMapSize(page: Page, width: number, height: number) {
  await expect.poll(() => page.evaluate(() => {
    const elements = ['#map-workspace', '#deckgl-overlay', 'canvas.maplibregl-canvas'];
    return elements.map(selector => {
      const element = document.querySelector(selector);
      return [element?.clientWidth, element?.clientHeight];
    });
  })).toEqual(Array(3).fill([width, height]));
}

test('both canvases and the selected anchor follow the desktop panel and viewport', async ({ page }) => {
  await page.goto('/');
  await expectMapSize(page, 920, 848);
  const camera = await page.evaluate(() => {
    const { dispatch, getState } = (window as TestWindow).__REDUX_STORE__;
    const { longitude, latitude } = getState().map.viewState;
    dispatch({ type: 'map/pushAnchor', payload: {
      lng: longitude, lat: latitude, alt: 0, label: 'Map center', timestamp: Date.UTC(2025, 0, 1),
    } });
    return getState().map.viewState;
  });
  const marker = page.getByRole('img', { name: 'Anchor A on map' });
  const expectCentered = async () => {
    await expect.poll(async () => {
      const map = await page.locator('#map-workspace').boundingBox();
      const point = await marker.boundingBox();
      if (!map || !point) return Infinity;
      return Math.hypot(point.x + point.width / 2 - map.x - map.width / 2,
        point.y + point.height / 2 - map.y - map.height / 2);
    }).toBeLessThan(2);
  };
  await expectCentered();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expectMapSize(page, 688, 716);
  await expectCentered();
  await page.getByRole('button', { name: 'Hide side panel' }).click();
  await expectMapSize(page, 1024, 716);
  await expectCentered();
  await page.getByRole('button', { name: 'Show side panel' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectMapSize(page, 1037, 848);
  await expectCentered();
  expect(await page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().map.viewState)).toEqual(camera);
});

test('reconnect keeps filters and Escape closes Settings without leaving Configure', async ({ page }) => {
  let offline = true;
  await page.route('**/api/v1/health', route => route.fulfill({ status: offline ? 503 : 200, json: {} }));
  await page.goto('/');
  const search = page.getByLabel('Search tools');
  await search.fill('density');
  const density = page.getByRole('button', { name: /Space-Time Kernel Density/ });
  await expect(density).toBeDisabled();
  const check = page.getByRole('button', { name: 'Check connection' });
  await check.click();
  offline = false;
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('GIS backend connected')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  await expect(search).toHaveValue('density');
  await expect(density).toBeEnabled();
  await density.focus();
  await page.keyboard.press('Enter');
  const cellSize = page.getByLabel('Grid Cell Size (meters)', { exact: true });
  await expect(cellSize).toBeHidden();
  await page.getByText('Grid and time', { exact: true }).click();
  await cellSize.fill('');
  await expect(cellSize).toHaveAttribute('aria-invalid', 'true');
  await cellSize.fill('0');
  await expect(cellSize).toHaveAttribute('aria-invalid', 'false');
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Check again' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
  await expect(page.locator('[aria-current="step"]')).toContainText('Configure');
  await expect(cellSize).toHaveValue('0');
});

test('a first sample opens Configure and waits for an explicit run', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  let runs = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/time-geography/execute')) runs++;
  });
  await page.goto('/');
  const sample = page.getByRole('button', { name: /Try a sample trip/ });
  await expect(sample).toBeVisible();
  await page.getByLabel('Tool categories').selectOption('analysis');
  await expect(sample).toBeHidden();
  await page.getByLabel('Tool categories').selectOption('all');
  await sample.press('Enter');
  await expect(page.getByLabel('Datetime Column')).toHaveValue('timestamp');
  await expect(page.getByLabel('User ID Column')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Presets' })).toHaveCount(0);
  await expect(page.getByLabel('Show 3D Axis')).toBeHidden();
  const stay = page.getByLabel('Visualize Stay Points');
  const minutes = page.getByLabel('Minimum Stay Duration (minutes)');
  await expect(minutes).toHaveCount(0);
  await stay.check();
  const detection = page.getByText('Stay detection', { exact: true });
  await expect(minutes).toBeHidden();
  await detection.click();
  await minutes.fill('8');
  await stay.uncheck();
  await expect(minutes).toHaveCount(0);
  await stay.check();
  await expect(page.getByText(/At least 8 min/)).toBeVisible();
  await detection.click();
  await expect(minutes).toHaveValue('8');
  await minutes.fill('');
  await expect(page.getByRole('button', { name: 'Run Analysis' })).toBeDisabled();
  await stay.uncheck();
  const run = page.getByRole('button', { name: 'Run Analysis' });
  await expect(run).toBeEnabled();
  expect(runs).toBe(0);
  await run.click();
  await expect(page.getByText('Analysis completed successfully')).toBeVisible();
  expect(runs).toBe(1);
  await page.getByRole('button', { name: 'New Analysis' }).click();
  await expect(sample).toBeHidden();
});

test('stay detection stays visibly nested under its checkbox in a short panel', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 636 });
  await page.goto('/');
  await page.getByRole('button', { name: /Try a sample trip/ }).click();
  const group = page.getByRole('group', { name: 'Stay point settings' });
  const stay = group.getByRole('checkbox', { name: 'Visualize Stay Points' });
  const detection = group.locator('details').filter({ hasText: 'Stay detection' });
  await expect(detection).toHaveCount(0);
  await stay.check();
  await expect(stay).toBeFocused();
  await expect(detection).toBeInViewport({ ratio: 1 });
  await expect(stay).toHaveAttribute('aria-controls', await detection.getAttribute('id') as string);
  const parent = await group.boundingBox();
  const child = await detection.boundingBox();
  expect(child!.x).toBeGreaterThan(parent!.x);
  await page.keyboard.press('Tab');
  const summary = detection.locator('summary');
  await expect(summary).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(detection.getByLabel('Departure Distance (meters)')).toBeInViewport({ ratio: 1 });
  await expect(summary).toBeFocused();
  await expect(stay).toBeInViewport();
  await stay.uncheck();
  await expect(detection).toHaveCount(0);
  await expect(stay).not.toHaveAttribute('aria-controls');
});

test('axis and time slice settings follow their parent controls and keep edits', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Space-Time Kernel Density/ }).click();
  await page.getByText('Map display', { exact: true }).click();
  const axes = page.getByLabel('Show 3D Coordinate Axes');
  const labels = page.getByLabel('Z-Axis Time Labels Interval');
  await labels.selectOption('4h');
  await axes.uncheck();
  await expect(labels).toHaveCount(0);
  await expect(page.getByLabel('Show 2D Ground Projection')).toBeVisible();
  await axes.check();
  await expect(labels).toHaveValue('4h');

  await page.getByText('Grid and time', { exact: true }).click();
  const method = page.getByLabel('Time Slice Method');
  const count = page.getByLabel('Number of Time Slices');
  await count.fill('12');
  await method.selectOption('fixed_duration');
  const settings = page.locator('#' + await method.getAttribute('aria-controls'));
  await expect(count).toHaveCount(0);
  await expect(settings.getByLabel('Slice Duration (hours)')).toBeVisible();
  await expect(settings.getByLabel('Align Slices To (anchor time)')).toBeVisible();
  await method.selectOption('equal_count');
  await expect(count).toHaveValue('12');
});

test('invalid optional values stay discoverable and Settings preserves the draft', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Space-Time Kernel Density/ }).click();
  await page.getByRole('button', { name: 'Use sample trip' }).click();
  const run = page.getByRole('button', { name: 'Run Analysis' });
  await expect(run).toBeEnabled();
  const grid = page.locator('summary').filter({ hasText: 'Grid and time' });
  await grid.press('Enter');
  const cellSize = page.getByLabel('Grid Cell Size (meters)', { exact: true });
  await cellSize.fill('-1');
  await grid.press('Enter');
  await expect(cellSize).toBeHidden();
  await expect(grid).toContainText('Check Grid Cell Size');
  await expect(run).toBeDisabled();
  await grid.press('Space');
  await cellSize.fill('150');
  await grid.click();
  await expect(grid).toContainText('150 m cells');
  await page.setViewportSize({ width: 720, height: 450 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const debug = page.getByLabel('Debug Mode', { exact: true });
  await expect(debug).toBeHidden();
  await page.getByText('Advanced settings', { exact: true }).click();
  await expect(debug).toBeVisible();
  await debug.focus();
  await page.keyboard.press('Tab');
  const metrics = page.getByLabel('Show Performance Metrics');
  await expect(metrics).toBeFocused();
  await expect(metrics).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(grid).toContainText('150 m cells');
  await expect(run).toBeEnabled();
});

test('switching to a file with different columns clears the previous grouping and stay field', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Try a sample trip/ }).click();
  await page.evaluate(() => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    dispatch({ type: 'data/addDataSource', payload: {
      id: 'multi', name: 'People and stops', createdAt: '2025-01-01', featureCount: 1,
      data: { type: 'FeatureCollection', features: [{
        type: 'Feature', geometry: { type: 'Point', coordinates: [-79.38, 43.65] },
        properties: { timestamp: '2025-01-01T10:00:00Z', person: 'A', stop: 'Park' },
      }] },
    } });
  });
  const dialog = page.getByRole('dialog', { name: 'Select Data Source' });
  await page.getByRole('button', { name: /Sample walk/ }).click();
  await dialog.getByRole('button', { name: /People and stops/ }).click();
  await page.getByLabel('User ID Column', { exact: true }).selectOption('person');
  await page.getByLabel('Visualize Stay Points').check();
  await page.getByText('Stay detection', { exact: true }).click();
  await page.getByLabel('Stay Location Field').selectOption('stop');
  await page.getByRole('button', { name: /People and stops/ }).click();
  await dialog.getByRole('button', { name: /Sample walk/ }).click();
  await expect(page.getByLabel('User ID Column')).toHaveCount(0);
  await expect(page.getByLabel('Departure Distance (meters)')).toBeVisible();
  const request = page.waitForRequest(r => r.url().endsWith('/time-geography/execute'));
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  expect((await request).postDataJSON().options).toMatchObject({ userIdField: '', stayField: '', visualizeStay: true });
});

test('a history rerun from Results requests a new analysis and restores its configuration', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('Data').click();
  await button('Upload').click();
  await page.getByRole('button', { name: /GeoJSON File/ }).click();
  const fixture = fileURLToPath(new URL('./fixtures/sample-trajectory.geojson', import.meta.url));
  await page.getByLabel('GeoJSON file', { exact: true }).setInputFiles(fixture);
  await expect(page.getByRole('checkbox', { name: 'Select sample-trajectory' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /3D Trajectory/ }).click();
  await page.getByRole('button', { name: /No data source selected/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /sample-trajectory/ }).click();
  await page.getByText('Map display', { exact: true }).click();
  await page.getByLabel('Show 2D Ground Path', { exact: true }).check();
  await button('Run Analysis').click();
  await expect(button('Locate')).toBeVisible();
  await button('Workflow History (1)').click();
  await button('Rerun').click();
  await expect(button('Append to existing map')).toBeVisible();
  await button('Append to existing map').click();
  await expect(button('Workflow History (2)')).toBeVisible();
  await button('Edit settings').click();
  await expect(page.getByText(/3D axes · Auto labels · Ground path/)).toBeVisible();
  await page.getByText('Map display', { exact: true }).click();
  await expect(page.getByLabel('Show 2D Ground Path', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Datetime Column')).toHaveValue('timestamp');
});
