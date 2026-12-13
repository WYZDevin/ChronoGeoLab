import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const fixture = fileURLToPath(new URL('./fixtures/sample-trajectory.geojson', import.meta.url));
const dataButton = (page: Page) => page.getByRole('navigation', { name: 'Workspace' })
  .getByRole('button', { name: /^Data\b/ });

async function openData(page: Page) {
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }));
  await page.goto('/');
  await dataButton(page).click();
}

async function downloadProject(page: Page) {
  const actions = page.getByRole('button', { name: 'Project actions' });
  await expect(actions).toHaveAttribute('aria-busy', 'false');
  await actions.click();
  const download = page.waitForEvent('download', { timeout: 10_000 });
  await page.getByRole('menuitem', { name: 'Export Project' }).click();
  const contents = await readFile(await (await download).path());
  await expect(actions).toHaveAttribute('aria-busy', 'false');
  return contents;
}

async function loadBackup(page: Page, buffer: Buffer) {
  const actions = page.getByRole('button', { name: 'Project actions' });
  await expect(actions).toHaveAttribute('aria-busy', 'false');
  await actions.click();
  const pick = page.waitForEvent('filechooser', { timeout: 10_000 });
  await page.getByRole('menuitem', { name: 'Load Project' }).click();
  await (await pick).setFiles({ name: 'project.json', mimeType: 'application/json', buffer });
}

test('a large GeoJSON backup survives a clean browser import, reload, and analysis', async ({ page, browser }, testInfo) => {
  const original = await readFile(fixture, 'utf8');
  const trajectory = JSON.parse(original);
  const largePath = testInfo.outputPath('large-trajectory.geojson');
  // Exercise the large-file upload path without inflating the analysis request.
  await writeFile(largePath, original + ' '.repeat(51 * 1024 * 1024));
  await openData(page);
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.getByRole('button', { name: /GeoJSON File/ }).click();
  await page.getByLabel('GeoJSON file', { exact: true }).setInputFiles(largePath);
  await page.getByRole('checkbox', { name: 'Select large-trajectory' }).check();

  const backup = await downloadProject(page);
  const project = JSON.parse(backup.toString());
  const [id] = Object.keys(project.dataSources);
  expect(project.selectedIds).toEqual([id]);
  expect(project.largeFileIds).toEqual([id]);
  expect(project.dataSources[id].data).toEqual(trajectory);

  const receiving = await browser.newPage();
  try {
    await openData(receiving);
    await loadBackup(receiving, backup);
    await expect(receiving.getByText('Project imported. 1 data source loaded.')).toBeVisible();
    await receiving.reload();
    await dataButton(receiving).click();
    await expect(receiving.getByRole('checkbox', { name: 'Select large-trajectory' })).toBeChecked();

    await receiving.getByRole('dialog', { name: 'Data Sources' }).getByRole('button', { name: 'Close', exact: true }).click();
    await receiving.getByRole('button', { name: /3D Trajectory/ }).click();
    await receiving.getByRole('button', { name: /No data source selected/ }).click();
    await receiving.getByRole('dialog').getByRole('button', { name: /large-trajectory/ }).click();
    await expect(receiving.getByLabel('Datetime Column')).toHaveValue('timestamp');
    const executed = receiving.waitForResponse(r => r.url().endsWith('/api/v1/tools/time-geography/execute'));
    await receiving.getByRole('button', { name: 'Run Analysis' }).click();
    const response = await executed;
    expect(response.request().postDataJSON().data).toEqual(trajectory);
    expect((await response.json()).success).toBe(true);
  } finally {
    await receiving.close();
  }
});

test('old complete backups still load and an incomplete backup leaves current data intact', async ({ page }) => {
  const trajectory = JSON.parse(await readFile(fixture, 'utf8'));
  const savedAt = '2025-01-01T10:00:00Z';
  const source = {
    id: 'old-source', name: 'Original trajectory', createdAt: savedAt,
    featureCount: trajectory.features.length, data: trajectory,
  };

  await openData(page);
  const old = { version: '1.0.0', savedAt, selectedIds: [source.id], dataSources: { [source.id]: source } };
  await loadBackup(page, Buffer.from(JSON.stringify(old)));
  await expect(page.getByText('Project imported. 1 data source loaded.')).toBeVisible();

  const missing = {
    ...source, id: 'missing-file', name: 'Missing large dataset',
    data: { type: 'FeatureCollection', features: [] },
  };
  const incomplete = { ...old, selectedIds: [missing.id], dataSources: { [missing.id]: missing } };
  await loadBackup(page, Buffer.from(JSON.stringify(incomplete)));
  await expect(page.getByRole('alert')).toContainText('missing the full data for "Missing large dataset"');
  await expect(page.getByRole('checkbox', { name: 'Select Original trajectory' })).toBeChecked();
  await page.reload();
  await dataButton(page).click();
  await expect(page.getByRole('checkbox', { name: 'Select Original trajectory' })).toBeChecked();
});
