import { expect, test, type Page } from '@playwright/test';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };

test.use({ timezoneId: 'America/New_York' });

async function configureCube(page: Page, scenario: 'grid' | 'missing' | 'partial') {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
  await page.goto('/');
  const cube = page.getByRole('button', { name: /Space-Time Cube/ });
  await expect(cube).toBeEnabled();
  await page.evaluate(async mode => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    const point = (timestamp: number | string, noise = 0, x = -79.38) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [x, 43.65] }, properties: { timestamp, noise },
    });
    const track = [point(1735725600), point('2025-01-02 10:00:00')];
    const grid = [point(mode === 'missing' ? '2025-01-03T10:00Z' : '2025-01-01T10:00Z', 10)];
    if (mode === 'grid') {
      grid.push(point('2025-01-02T10:00Z', 90));
      // Exercise the chunked in-memory worker path for a large-file stub.
      for (let i = 0; i < 8200; i++) grid.push(point('2025-01-01T10:00Z', 777, -80 + i / 100000));
      const cache = await import('/src/services/large-file-cache.ts');
      cache.setLargeFile('env', { type: 'FeatureCollection', features: grid });
    }
    for (const [id, name, features] of [['track', 'Test trajectory', track], ['env', 'Station data', grid]] as const) {
      dispatch({ type: 'data/addDataSource', payload: {
        id, name, createdAt: '2025-01-01', featureCount: features.length, fieldNames: ['timestamp', 'noise'],
        data: { type: 'FeatureCollection', features: id === 'env' && mode === 'grid' ? [] : features },
      } });
    }
  }, scenario);
  await cube.click();
  await page.getByRole('button', { name: /No data source selected/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Test trajectory/ }).click();
  await page.locator('#datetime-column').selectOption('timestamp');
  await page.locator('#option-timeSlices').fill('2');
  await page.locator('#option-groundProjection').check();
  await page.locator('#option-envDataset').selectOption('env');
  await page.locator('#option-envField').selectOption('noise');
}

test('joins a cached grid locally, plays actual UTC slices and keeps earlier results on append', async ({ page }) => {
  await configureCube(page, 'grid');
  const request = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/space-time-cube/execute'));
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await expect(page.getByText('Analysis completed successfully')).toBeVisible();
  const sent = (await request).postDataJSON();
  expect(sent.options.envField).toBe('env_exposure');
  expect(sent.options).not.toHaveProperty('envDatasetData');
  expect(sent.options).not.toHaveProperty('envDataset');
  expect(sent.data.features.map((f: GeoJSON.Feature) => f.properties?.env_exposure)).toEqual([10, 90]);

  const slider = page.getByRole('slider', { name: 'Playback time' });
  await slider.press('Home');
  await expect(page.getByText('Slice 1 of 2')).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuetext', '2025-01-01 10:00 – 2025-01-01 22:00 UTC');
  await page.getByRole('button', { name: 'Slice mode' }).click();
  await slider.press('ArrowRight');
  await expect(page.getByText('Slice 2 of 2')).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuetext', '2025-01-01 22:00 – 2025-01-02 10:00 UTC');
  await page.getByRole('button', { name: '4x', exact: true }).click();
  await page.getByRole('button', { name: 'Loop playback' }).click();
  await page.getByTitle('Play', { exact: true }).click();
  await expect(page.getByText('Slice 1 of 2')).toBeVisible();
  await expect(page.getByText('Slice 2 of 2')).toBeVisible();
  await expect(page.getByText('Slice 1 of 2')).toBeVisible();
  await page.getByTitle('Reset (show all)').click();
  await expect(slider).toHaveValue('2');
  await expect(page.getByRole('button', { name: 'Slice mode' })).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: /Edit settings/ }).click();
  await page.locator('#option-timeSlices').fill('1');
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await page.getByRole('button', { name: 'Append to existing map' }).click();
  await expect.poll(() => page.evaluate(() => {
    const { datasets, layers } = (window as TestWindow).__REDUX_STORE__.getState().map;
    return layers.filter(l => l.datasetId.startsWith('space-time-cube')).map(l =>
      datasets[l.datasetId].data.features.map(f => f.properties?.env_value));
  })).toEqual([[10, 90], [50]]);
  await expect(page.getByText('Slice 2 of 2')).toBeVisible();
});

test('reports zero coverage without submitting a count analysis', async ({ page }) => {
  await configureCube(page, 'missing');
  let executions = 0;
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().endsWith('/space-time-cube/execute')) executions++;
  });
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await expect(page.getByRole('alert')).toContainText('No environmental readings matched');
  expect(executions).toBe(0);
});

test('reports partial coverage on the result screen', async ({ page }) => {
  await configureCube(page, 'partial');
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await expect(page.getByText(/Environmental exposure matched 1 of 2/)).toBeVisible();
});
