import { expect, test } from '@playwright/test';

test('STKDE previews time gaps, restores automatic sampling and compares slices', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  await page.getByRole('button', { name: /Space-Time Kernel Density/ }).click();
  await page.getByRole('button', { name: 'Use sample trip' }).click();
  await expect(page.getByText('Estimated time coverage')).toBeVisible({ timeout: 15000 });
  await page.getByText('Grid and time', { exact: true }).click();
  await page.getByLabel('Time Slice Method').selectOption('fixed_duration');
  await expect(page.getByText(/No 3D hotspots will appear/)).toBeVisible();
  await page.getByRole('button', { name: 'Use automatic time settings' }).click();
  await expect(page.getByLabel('Number of Time Slices')).toHaveValue('0');
  await page.getByLabel('Density measure').selectOption('time_weighted');
  const run = page.getByRole('button', { name: 'Run Analysis' });
  await expect(run).toBeDisabled();
  await page.getByLabel(/This is one person/).check();
  await page.getByText('Advanced smoothing', { exact: true }).click();
  await page.getByLabel('Temporal bandwidth (min)').fill('3');
  await page.getByLabel('Spatial bandwidth (m)').fill('180');
  await expect(page.getByText('100%', { exact: true })).toBeVisible();
  const response = page.waitForResponse(r => r.url().endsWith('/stkde/execute') && r.request().method() === 'POST');
  await run.click();
  const result = await (await response).json();
  expect(result.runMeta.stkde).toMatchObject({
    sliceCount: 10, densityMeasure: 'time_weighted', totalWeight: 30,
    spatialBandwidthMeters: 180, temporalBandwidthSeconds: 180, coveredPoints: 16,
  });
  await expect(page.getByText('STKDE · P97.5–P99').first()).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: '2D slice', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Playback time' });
  await slider.fill('5');
  await expect(page.getByText('Slice 5 of 10')).toBeVisible();
  await page.getByText('Compare time slices').click();
  await page.getByLabel('A', { exact: true }).selectOption('2');
  await page.getByRole('button', { name: 'Show slice A in 2D' }).click();
  await expect(slider).toHaveValue('3');
  await page.getByRole('button', { name: 'Show slice B in 2D' }).click();
  await expect(slider).toHaveValue('10');
  await page.getByRole('button', { name: '3D stack' }).click();
  await expect(page.getByText('Cumulative', { exact: true })).toBeVisible();
});
