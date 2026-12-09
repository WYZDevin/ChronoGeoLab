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
  await page.getByLabel('Show 2D Ground Path', { exact: true }).check();
  await button('Run Analysis').click();
  await expect(button('Locate')).toBeVisible();
  await button('Workflow History (1)').click();
  await button('Rerun').click();
  await expect(button('Append to existing map')).toBeVisible();
  await button('Append to existing map').click();
  await expect(button('Workflow History (2)')).toBeVisible();
  await button('Edit settings').click();
  await expect(page.getByLabel('Show 2D Ground Path', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Datetime Column')).toHaveValue('timestamp');
});
