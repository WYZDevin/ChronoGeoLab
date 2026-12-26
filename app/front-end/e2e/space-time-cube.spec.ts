import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import Papa from 'papaparse';
import type store from '../src/stores/store';

type TestWindow = Window & { __REDUX_STORE__: typeof store };

test.use({ timezoneId: 'America/New_York' });

async function configureCube(page: Page, scenario: 'grid' | 'missing' | 'partial' | 'presence' | 'dynamic') {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
  await page.goto('/');
  const cube = page.getByRole('button', { name: /Space-Time Cube/ });
  await expect(cube).toBeEnabled();
  await page.evaluate(async mode => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    const point = (timestamp: number | string, value = 0, x = -79.38) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [x, 43.65] },
      properties: { timestamp, [mode === 'dynamic' ? 'pm25' : 'noise']: value },
    });
    const track = mode === 'dynamic'
      ? ['10:50', '11:00', '11:30', '12:00', '12:20'].map((time, index) => {
          const fix = point('2025-01-01T' + time + 'Z');
          return { ...fix, properties: { ...fix.properties, person: index < 3 ? 'A' : 'B' } };
        })
      : mode === 'presence'
      ? [0, 720, 2400, 3000].map(dt => point(1735725600 + dt, 0, dt ? -79.37 : -79.38))
      : [point(1735725600), point('2025-01-02 10:00:00')];
    const grid = [point(mode === 'missing' ? '2025-01-03T10:00Z' : '2025-01-01T10:00Z', 10)];
    if (mode === 'grid' || mode === 'dynamic') {
      grid.push(mode === 'grid' ? point('2025-01-02T10:00Z', 90) : point('2025-01-01T11:00Z', 30));
      // Exercise the chunked in-memory worker path for a large-file stub.
      for (let i = 0; i < 8200; i++) grid.push(point('2025-01-01T10:00Z', 777, -80 + i / 100000));
      const cache = await import('/src/services/large-file-cache.ts');
      cache.setLargeFile('env', { type: 'FeatureCollection', features: grid });
    }
    for (const [id, name, features] of [['track', 'Test trajectory', track], ['env', 'Station data', grid]] as const) {
      dispatch({ type: 'data/addDataSource', payload: {
        id, name, createdAt: '2025-01-01', featureCount: features.length, fieldNames: Object.keys(features[0].properties),
        data: { type: 'FeatureCollection', features: id === 'env' && grid.length > 8000 ? [] : features },
      } });
    }
  }, scenario);
  await cube.click();
  await page.getByRole('button', { name: /No data source selected/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Test trajectory/ }).click();
  await page.locator('#datetime-column').selectOption('timestamp');
  await page.getByText('Grid and time', { exact: true }).click();
  await page.locator('#option-timeSlices').fill('2');
  await page.getByText('Map display', { exact: true }).click();
  await page.locator('#option-groundProjection').check();
  await page.getByText('Environmental data', { exact: true }).click();
  await page.locator('#option-envDataset').selectOption('env');
  await page.locator('#option-envField').selectOption(scenario === 'dynamic' ? 'pm25' : 'noise');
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
  await page.getByText('Grid and time', { exact: true }).click();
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

test('integrates local hourly readings, reports missing time and exports individual exposure', async ({ page }) => {
  await configureCube(page, 'dynamic');
  await page.locator('#option-cubeMeasure').selectOption('dynamic_exposure');
  await page.locator('#option-userIdField').selectOption('person');
  await page.getByText(/Edit gap and time settings/).click();
  await page.locator('#option-maxGapMinutes').fill('30');
  await page.locator('#option-observationStart').fill('2025-01-01T10:00');
  await page.locator('#option-observationEnd').fill('2025-01-01T13:00');
  await page.locator('#option-exposureUnit').selectOption('µg/m³');
  await page.getByText('Exposure settings', { exact: true }).click();
  await page.locator('#option-exposureThreshold').fill('10');
  await page.locator('#option-envField').selectOption('');
  const run = page.getByRole('button', { name: 'Run Analysis' });
  await expect(run).toBeDisabled();
  await page.locator('#option-envField').selectOption('pm25');
  const requests: Record<string, unknown>[] = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().endsWith('/space-time-cube/execute')) requests.push(r.postDataJSON());
  });
  await run.click();
  const report = page.getByRole('region', { name: 'Dynamic exposure results' });
  await expect(report).toContainText('25 µg/m³');
  await expect(report).toContainText('16.667 µg/m³·h');
  await expect(report).toContainText('30 min');
  await expect(report).toContainText('66.67%');
  await expect(report).toContainText('Matched share of planned time');
  await expect(report).toContainText('11.11%');
  await expect(report).toContainText('No reading for this hour');
  expect(requests).toHaveLength(2);
  for (const body of requests) {
    expect(body.options).not.toHaveProperty('envDatasetData');
    expect(body.options).not.toHaveProperty('envDataset');
    expect(body.sourceDatasetIds).toEqual(['track', 'env']);
  }
  expect(requests[0]).not.toHaveProperty('exposureSamples');
  expect(requests[1].exposureSamples).toHaveProperty('values', [
    ...Array(10).fill(10), ...Array(30).fill(30), ...Array(20).fill(null),
  ]);
  await report.getByRole('combobox').selectOption({ label: 'B' });
  await expect(report).toContainText('Unavailable');
  await expect(report).toContainText('0.00%');
  await report.getByRole('combobox').selectOption({ label: 'A' });
  await expect(report).toContainText('100.00%');
  const download = page.waitForEvent('download');
  await report.getByRole('button', { name: /Exposure CSV/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('dynamic-exposure.csv');
  const csv = Papa.parse(await readFile(await file.path(), 'utf8'), { header: true });
  expect(csv.errors).toEqual([]);
  expect(csv.data).toMatchObject([
    { scope: 'pooled', mean: '25', matchedSeconds: '2400', aboveThresholdSeconds: '1800', plannedSeconds: '21600' },
    { scope: 'person', person: 'A', mean: '25', indicator: 'pm25', threshold: '10', unit: 'µg/m³' },
    { scope: 'person', person: 'B', mean: '', integral: '', missingTimeSeconds: '1200', coverage: '0' },
  ]);
  await expect.poll(() => page.evaluate(() => {
    const { datasets } = (window as TestWindow).__REDUX_STORE__.getState().map;
    return datasets['stc-ground']?.data.features[0].properties?.env_value;
  })).toBe(25);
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

test('previews missing time, maps person-minutes and switches to distinct people', async ({ page }) => {
  await configureCube(page, 'presence');
  const measure = page.getByLabel('What should each cube show?');
  await expect(measure).toHaveAccessibleDescription(/average environmental reading/);
  await page.locator('#option-envDataset').selectOption('');
  await expect(measure).toHaveAccessibleDescription(/how many GPS points/);
  await page.locator('#option-envDataset').selectOption('env');
  await measure.selectOption('person_minutes');
  await expect(measure).toHaveAccessibleDescription(/20 person-minutes/);
  await expect(page.locator('#option-envDataset')).toHaveCount(0);
  const run = page.getByRole('button', { name: 'Run Analysis' });
  await expect(run).toBeDisabled();
  await page.locator('#option-singlePerson').check();
  await page.getByText(/Edit gap and time settings/).click();
  await page.locator('#option-observationStart').fill('2025-01-01T10:00');
  await expect(run).toBeDisabled();
  await page.locator('#option-observationEnd').fill('2025-01-01T11:00');
  await page.locator('#option-timeSlices').fill('6');
  await page.locator('#option-cellSizeMeters').fill('200');
  const preview = page.getByRole('button', { name: 'Preview quality index' });
  await preview.click();
  const report = page.getByLabel('Trajectory quality report');
  const meter = report.getByRole('meter', { name: 'Trajectory quality index' });
  const details = report.getByText('Coverage details and timeline');
  await expect(meter).toHaveAttribute('aria-valuenow', '36.67');
  await expect(page.getByLabel('Inspect interval')).toBeHidden();
  await details.click();
  await expect(report).toContainText('36.67%');
  await expect(report).toContainText('28 min');
  await page.getByLabel('Inspect interval').selectOption('1');
  await expect(report).toContainText('2025-01-01 10:12:00 – 2025-01-01 10:40:00');
  await page.locator('#option-maxGapMinutes').fill('12');
  await expect(report).toHaveCount(0);
  await preview.click();
  await details.click();
  await expect(report.getByRole('row')).toHaveCount(5);
  const sent = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/space-time-cube/execute'));
  await run.click();
  await expect(page.getByText('Analysis completed successfully')).toBeVisible();
  expect((await sent).postDataJSON().options).not.toHaveProperty('envDataset');
  await expect(meter).toHaveAttribute('aria-valuenow', '36.67');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Quality CSV/ }).click();
  expect((await download).suggestedFilename()).toBe('trajectory-quality.csv');
  const colorFields = () => page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().map.layers
    .filter(l => l.datasetId.startsWith('space-time-cube') || l.datasetId.startsWith('stc-ground'))
    .map(l => l.config.colorField));
  await expect.poll(colorFields).toEqual(['person_minutes', 'person_minutes']);
  await page.getByRole('button', { name: /Edit settings/ }).click();
  await measure.selectOption('unique_individuals');
  await expect(measure).toHaveAccessibleDescription(/Each person counts once/);
  await page.getByText(/Edit gap and time settings/).click();
  await page.locator('#option-gapHandling').selectOption('linear');
  await run.click();
  await expect(meter).toHaveAttribute('aria-valuenow', '36.67');
  await details.click();
  await expect(report).toContainText('83.33%');
  await page.getByRole('button', { name: 'Overwrite previous map' }).click();
  await expect.poll(colorFields).toEqual(['unique_individuals', 'unique_individuals']);
});

test('one ID scopes quality, both exposure requests and history without modifying the source', async ({ page }) => {
  await configureCube(page, 'dynamic');
  const sent: { options: Record<string, unknown>; data: GeoJSON.FeatureCollection }[] = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().endsWith('/space-time-cube/execute')) sent.push(r.postDataJSON());
  });
  await page.locator('#option-cubeMeasure').selectOption('dynamic_exposure');
  await page.locator('#option-userIdField').selectOption('person');
  const all = page.getByRole('radio', { name: 'All IDs' });
  await expect(all).toBeChecked();
  await page.getByRole('radio', { name: 'One ID' }).check();
  const run = page.getByRole('button', { name: 'Run Analysis' });
  const preview = page.getByRole('button', { name: 'Preview quality index' });
  await expect(run).toBeDisabled();
  await expect(preview).toBeDisabled();
  const picker = page.getByLabel('Person or trajectory ID', { exact: true });
  await picker.selectOption('A');
  await preview.click();
  await expect(page.getByLabel('Trajectory quality report')).toBeVisible();
  await picker.selectOption('B');
  await expect(page.getByLabel('Trajectory quality report')).toBeHidden();
  await picker.selectOption('A');
  await run.click();
  await expect(page.getByText('Selected ID · person = A')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Dynamic exposure results' })).toBeVisible();
  await page.getByRole('button', { name: 'Workflow History (1)' }).click();
  await page.getByRole('button', { name: 'Rerun' }).click();
  await page.getByRole('button', { name: 'Append to existing map' }).click();
  await expect(page.getByRole('button', { name: 'Workflow History (2)' })).toBeVisible();
  expect(sent).toHaveLength(5);
  for (const body of sent) {
    expect(body.options).not.toHaveProperty('focusId');
    expect(body.data.features.map(f => f.properties?.person)).toEqual(['A', 'A', 'A']);
  }
  await page.getByRole('button', { name: 'Edit settings' }).click();
  await expect(picker).toHaveValue('A');
  await all.check();
  await preview.click();
  await expect(page.getByLabel('Trajectory quality report')).toBeVisible();
  expect(sent.at(-1)?.data.features).toHaveLength(5);
});
