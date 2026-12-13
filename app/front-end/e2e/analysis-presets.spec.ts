import { expect, test, type Page } from '@playwright/test';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };
const minStay = 'Minimum Stay Duration (minutes)';

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(12_000);
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
  await page.goto('/');
});

async function savePreset(page: Page, name: string, action = 'Save as preset') {
  await page.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Preset name').fill(name);
  await dialog.getByRole('button', { name: action === 'Update preset' ? 'Update' : 'Save preset', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

async function editPreset(page: Page, name: string) {
  await page.getByRole('button', { name: 'My Presets' }).click();
  await page.getByRole('dialog', { name: 'My Presets' }).getByRole('button', { name: `Edit ${name}`, exact: true }).click();
}

async function selectDataset(page: Page, current: string, next: string) {
  await page.getByRole('button', { name: new RegExp(current) }).click();
  await page.getByRole('dialog', { name: 'Select Data Source' }).getByRole('button', { name: new RegExp(next) }).click();
}

test('saves a draft, binds a different dataset without running, and edits or copies presets after a run', async ({ page }) => {
  await expect(page.getByRole('button', { name: /3D Trajectory/ })).toBeEnabled();
  await page.evaluate(() => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    for (const [id, name, column, person] of [
      ['first', 'Dataset One', 'timestamp', 123], ['second', 'Dataset Two', 'observed_at', 'one'],
    ] as const) {
      const features = [0, 3, 6, 9].map(minutes => ({
        type: 'Feature' as const, geometry: { type: 'Point', coordinates: [-79.38 + minutes / 1000, 43.65] },
        properties: { [column]: new Date(Date.UTC(2025, 0, 1, 10, minutes)).toISOString(), person },
      }));
      dispatch({ type: 'data/addDataSource', payload: {
        id, name, createdAt: '2025-01-01', featureCount: features.length,
        data: { type: 'FeatureCollection', features },
      } });
    }
  });
  const requests: { options: { minStayMinutes: number }; attributes: { time: string } }[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/time-geography/execute')) requests.push(request.postDataJSON());
  });

  await page.getByRole('button', { name: /3D Trajectory/ }).click();
  await selectDataset(page, 'No data source selected', 'Dataset One');
  await page.getByLabel('Datetime Column').selectOption('timestamp');
  await page.getByLabel('User ID Column', { exact: true }).selectOption('person');
  await page.getByLabel('Visualize Stay Points', { exact: true }).check();
  await page.getByText('Stay detection', { exact: true }).click();
  await page.getByLabel(minStay, { exact: true }).fill('5');
  await savePreset(page, 'Commute');

  await page.getByLabel(minStay, { exact: true }).fill('9');
  await savePreset(page, 'Long stops', 'Save as new preset');
  await selectDataset(page, 'Dataset One', 'Dataset Two');
  const presets = page.getByRole('combobox', { name: 'Presets', exact: true });
  await presets.selectOption({ label: 'Commute' });
  await expect(page.getByLabel(minStay, { exact: true })).toHaveValue('5');
  await expect(page.getByLabel('Datetime Column')).toHaveValue('');
  await expect(page.getByLabel('User ID Column', { exact: true })).toHaveValue('');
  await page.getByLabel('Datetime Column').selectOption('observed_at');
  const run = page.getByRole('button', { name: 'Run Analysis', exact: true });
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: 'Skip user id column' }).click();
  expect(requests).toHaveLength(0);
  await run.click();
  await expect(page.getByText('Analysis completed successfully')).toBeVisible();
  expect(requests).toMatchObject([{ options: { minStayMinutes: 5 }, attributes: { time: 'observed_at' } }]);
  await savePreset(page, 'Second file settings');

  await page.getByRole('button', { name: 'New Analysis' }).click();
  await editPreset(page, 'Commute');
  await expect(page.getByLabel('Preferred datetime column')).toHaveValue('timestamp');
  await page.getByText('Stay detection', { exact: true }).click();
  await page.getByLabel(minStay, { exact: true }).fill('7');
  await savePreset(page, 'Commute', 'Update preset');
  await page.getByRole('button', { name: /Workflow History/ }).click();
  await page.getByRole('button', { name: 'Rerun' }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].options.minStayMinutes).toBe(5);

  await page.reload();
  await editPreset(page, 'Commute');
  await expect(page.getByLabel(minStay, { exact: true })).toHaveValue('7');
  await presets.selectOption({ label: 'Long stops' });
  await expect(page.getByLabel(minStay, { exact: true })).toHaveValue('9');
  await expect(presets.getByRole('option', { name: 'Second file settings' })).toHaveCount(1);
  expect(requests).toHaveLength(2);
});

test('opens and updates a prism preset with the current anchors and road file chosen independently', async ({ page }) => {
  const anchors = [
    { lng: -79.38, lat: 43.65, timestamp: Date.UTC(2025, 0, 1, 10), alt: 0, label: 'Start on this map' },
    { lng: -79.379, lat: 43.65, timestamp: Date.UTC(2025, 0, 1, 10, 10), alt: 0, label: 'End on this map' },
  ];
  let builds = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/space-time-prism/execute')) builds++;
  });
  await page.getByRole('button', { name: 'Start Prism Explorer' }).click();
  await page.getByRole('button', { name: 'Network + Hull', exact: true }).click();
  await page.getByLabel('Travel mode').selectOption('cycling');
  await page.getByLabel('Time slices', { exact: true }).fill('7');
  await page.getByLabel('Min. activity (min)').fill('2');
  await savePreset(page, 'Cycling prism');
  await page.getByRole('button', { name: 'Close explorer' }).click();

  await editPreset(page, 'Cycling prism');
  await expect(page.getByLabel('Travel mode')).toHaveValue('cycling');
  await expect(page.getByLabel('Time slices', { exact: true })).toHaveValue('7');
  await expect(page.getByRole('button', { name: 'Start Building' })).toHaveCount(0);
  await page.getByLabel('Time slices', { exact: true }).fill('9');
  await savePreset(page, 'Cycling prism', 'Update preset');
  expect(builds).toBe(0);
  await page.evaluate(pair => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    dispatch({ type: 'prismExplorer/setAnchorA', payload: pair[0] });
    dispatch({ type: 'prismExplorer/setAnchorB', payload: pair[1] });
  }, anchors);
  const roads = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: { highway: 'residential' },
    geometry: { type: 'LineString', coordinates: anchors.map(({ lng, lat }) => [lng, lat]) },
  }] };
  await page.getByText('Road network and speed').click();
  await page.getByLabel('Road network GeoJSON').setInputFiles({
    name: 'local-roads.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(roads)),
  });
  await expect(page.getByText('local-roads.geojson', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start Building' }).click();
  await expect(page.getByRole('region', { name: 'Prism result' })).toBeVisible();
  await savePreset(page, 'Completed prism', 'Save as new preset');
  const saved = await page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().analysisPresets.items[0]);
  expect(saved.settings.options).toEqual({
    speedMode: 'cycling', customSpeed: 5, speedAdjustment: 'off', speedFactor: 0.7, minActivityMinutes: 2, timeSlices: 9,
  });
  expect(builds).toBe(1);
});
