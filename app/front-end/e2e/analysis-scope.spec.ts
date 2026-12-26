import { expect, test } from '@playwright/test';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };

test('offers the offline example and selects an ID beyond the first page of cached data', async ({ page }) => {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
  await page.goto('/');
  await page.getByText('Group analysis in Python').click();
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download Python example' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('group_analysis.py');
  expect(await download.failure()).toBeNull();
  await page.evaluate(async () => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    const { setLargeFile } = await import('/src/services/large-file-cache.ts');
    const features = Array.from({ length: 220 }, (_, i) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [0, i / 1000] },
      properties: { uid: Math.floor(i / 2), timestamp: 1735725600 + i, trip: 'T' },
    }));
    setLargeFile('large', { type: 'FeatureCollection', features });
    dispatch({ type: 'data/addDataSource', payload: {
      id: 'large', name: 'Cached path', fieldNames: ['timestamp', 'uid', 'trip'],
      createdAt: '2025-01-01', featureCount: features.length, data: { type: 'FeatureCollection', features: [] },
    } });
  });
  await page.getByRole('button', { name: /3D Trajectory/ }).click();
  await page.getByRole('button', { name: /No data source selected/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Cached path/ }).click();
  const id = page.getByLabel('User ID Column', { exact: true });
  await id.selectOption('uid');
  const one = page.getByRole('radio', { name: 'One ID' });
  await one.check();
  await page.getByLabel('Search IDs').fill('109');
  const picker = page.getByLabel('Person or trajectory ID');
  await picker.selectOption('109');
  await id.selectOption('trip');
  await expect(page.getByRole('radio', { name: 'All IDs' })).toBeChecked();
  await id.selectOption('uid');
  await one.check();
  await picker.selectOption('0');
  const req = page.waitForRequest(r => r.url().endsWith('/time-geography/execute'));
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  expect((await req).postDataJSON().data.features.map((f: GeoJSON.Feature) => f.properties?.uid)).toEqual([0, 0]);
  await expect(page.getByText('Selected ID · uid = 0')).toBeVisible();
});
