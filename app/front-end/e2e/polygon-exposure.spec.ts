import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import Papa from 'papaparse';

test.use({ timezoneId: 'America/Toronto' });

test.beforeEach(async ({ page }) => {
  // Keep the GIS calls real. Only the external basemap needs a substitute.
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
  await page.goto('/');
});

async function estimate(page: Page) {
  const request = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/api/v1/exposure/polygons'));
  await page.getByRole('button', { name: 'Run polygon exposure' }).click();
  await expect(page.getByRole('region', { name: 'Polygon exposure results' })).toBeVisible();
  return (await request).postDataJSON() as {
    kind: string;
    indicator: string;
    averaging: string;
    track: GeoJSON.FeatureCollection;
    environment: GeoJSON.FeatureCollection;
  };
}

async function downloadRows(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Polygon exposure CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('polygon-exposure.csv');
  const csv = Papa.parse<Record<string, string>>(await readFile(await file.path(), 'utf8'), {
    header: true, skipEmptyLines: true,
  });
  expect(csv.errors).toEqual([]);
  return csv.data;
}

test('Cube sample weights polygon readings by time, including the stop, and exports the selected indicator', async ({ page }) => {
  await page.getByRole('button', { name: /^Space-Time Cube/ }).click();
  await page.getByRole('button', { name: 'Use sample trip' }).click();
  await page.getByLabel('What should each cube show?').selectOption('person_minutes');
  await page.getByLabel('This dataset covers one person').check();
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await page.getByText('Polygon exposure', { exact: true }).click();
  await page.getByRole('button', { name: 'Use sample polygons' }).click();
  const indicator = page.getByRole('combobox', { name: 'Indicator', exact: true });
  await indicator.selectOption('pm25');
  const sent = await estimate(page);
  expect(sent).toMatchObject({ kind: 'path', indicator: 'pm25', averaging: 'arithmetic' });
  expect(sent.environment.features.map(f => f.properties)).toEqual([{ pm25: 25 }, { pm25: 40 }, { pm25: 10 }]);
  for (const { properties, geometry } of sent.track.features) {
    expect(Object.keys(properties!).sort()).toEqual(['duration_seconds', 'time_value', 'user_id']);
    expect(geometry.type).toBe('LineString');
    if (geometry.type === 'LineString') {
      for (const point of geometry.coordinates) expect(point).toHaveLength(2);
    }
  }
  const report = page.getByRole('region', { name: 'Polygon exposure results' });
  await expect(report).toContainText('Time-weighted mean');
  await expect(report).toContainText('100.00%');
  // The sample spends approximately 6, 2 and 22 minutes in the three zones.
  const pooled = (await downloadRows(page)).find(row => row.scope === 'pooled');
  expect(pooled).toMatchObject({ indicator: 'pm25', weight: 'duration', weightUnit: 's' });
  expect(Number(pooled!.exposure)).toBeCloseTo(15, 2);
  expect(Number(pooled!.totalWeight)).toBeCloseTo(1800);
  expect(Number(pooled!.coveredWeight)).toBeCloseTo(1800);

  await indicator.selectOption('noise_db');
  await expect(report).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'Averaging' })).toHaveValue('energy');
  expect(await estimate(page)).toMatchObject({ indicator: 'noise_db', averaging: 'energy' });
  await expect(report).toContainText(/59\.73\d? dB/);
  const noise = (await downloadRows(page)).find(row => row.scope === 'pooled');
  expect(noise).toMatchObject({ indicator: 'noise_db', averaging: 'energy' });
  const energyMean = 10 * Math.log10((6 * 1e6 + 2 * 1e7 + 22 * 1e5) / 30);
  expect(Number(noise!.exposure)).toBeCloseTo(energyMean, 2);
});

test('Cube keeps unmatched participants in coverage and leaves their exported mean blank', async ({ page }) => {
  const features = ['A', 'B'].flatMap(person => [0, 5].map(minute => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-79.39 + minute / 10000, person === 'A' ? 43.65 : 43.66] },
    properties: { person, timestamp: `2025-06-01T12:0${minute}:00Z` },
  })));
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.getByRole('button', { name: /GeoJSON File/ }).click();
  await page.getByLabel('GeoJSON file', { exact: true }).setInputFiles({
    name: 'participants.geojson', mimeType: 'application/geo+json',
    buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features })),
  });
  await expect(page.getByRole('checkbox', { name: 'Select participants' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Space-Time Cube/ }).click();
  await page.getByRole('button', { name: /No data source selected/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /participants/ }).click();
  await page.getByLabel('What should each cube show?').selectOption('person_minutes');
  await page.locator('#option-userIdField').selectOption('person');
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await page.getByText('Polygon exposure', { exact: true }).click();
  await page.getByRole('button', { name: 'Use sample polygons' }).click();
  await page.getByRole('combobox', { name: 'Indicator', exact: true }).selectOption('pm25');
  await estimate(page);
  const report = page.getByRole('region', { name: 'Polygon exposure results' });
  await expect(report).toContainText('50.00%');
  await report.getByLabel('Polygon exposure for').selectOption({ label: 'B' });
  await expect(report).toContainText('No match');
  const rows = await downloadRows(page);
  expect(rows.find(row => row.scope === 'pooled')).toMatchObject({ exposure: '40', coverage: '0.5' });
  expect(rows.find(row => row.person === 'B')).toMatchObject({ exposure: '', coverage: '0' });
});

test('Prism joins uploaded hourly polygons in UTC and distinguishes dwell, length and slice weights', async ({ page }) => {
  await page.getByRole('button', { name: /^Space-Time Prism/ }).click();
  for (const [slot, lng] of [['A', '-79.38'], ['B', '-79.379']]) {
    await page.getByLabel(`Anchor ${slot} latitude`).fill('43.65');
    await page.getByLabel(`Anchor ${slot} longitude`).fill(lng);
  }
  await page.getByLabel('Anchor A local time').fill('2025-06-01T08:00');
  await page.getByLabel('Time budget (min)').fill('10');
  await page.getByText('Road network and speed').click();
  await page.getByLabel('Road network GeoJSON').setInputFiles('../../python/examples/roads.geojson');
  await expect(page.getByText('roads.geojson', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start Building' }).click();
  await page.getByText('Polygon exposure', { exact: true }).click();

  const zones: GeoJSON.FeatureCollection = JSON.parse(await readFile('public/examples/polygon-exposure.geojson', 'utf8'));
  for (const zone of zones.features) zone.properties = { ...zone.properties, hour: 12 };
  await page.getByLabel('Environment GeoJSON').setInputFiles({
    name: 'hourly.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(zones)),
  });
  await page.getByRole('combobox', { name: 'Indicator', exact: true }).selectOption('pm25');
  const sent = await estimate(page);
  expect(sent.kind).toBe('prism');
  expect(sent.environment.features.map(f => f.properties)).toEqual([
    { pm25: 25, hour: 12 }, { pm25: 40, hour: 12 }, { pm25: 10, hour: 12 },
  ]);
  const report = page.getByRole('region', { name: 'Polygon exposure results' });
  await expect(report).toContainText('Potential dwell time (PDT)');
  await expect(report).toContainText('Road length');
  await expect(report).toContainText('Time slices (UTC)');
  const rows = await downloadRows(page);
  const network = rows.filter(row => row.scope === 'network');
  expect(network).toHaveLength(2);
  const dwell = network.find(row => row.weight === 'pdt');
  const length = network.find(row => row.weight === 'length');
  expect(dwell?.weightUnit).toBe('m·s');
  expect(length?.weightUnit).toBe('m');
  expect(Number(dwell!.exposure)).toBeCloseTo(36.32, 1);
  expect(Number(length!.exposure)).toBeCloseTo(35.66, 1);
  const slices = rows.filter(row => row.scope === 'slice');
  expect(slices).toHaveLength(15);
  expect(slices[0]).toMatchObject({ weight: 'uniform', elapsedSeconds: '0' });
  expect(slices.at(-1)).toMatchObject({ weight: 'uniform', elapsedSeconds: '600' });
  expect(Number(slices[0].exposure)).toBeCloseTo(40);
  for (const row of rows) expect(Number(row.coverage)).toBeCloseTo(1);
});
