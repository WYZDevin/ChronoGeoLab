import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type reduxStore from '../src/stores/store';
import type { AssistantRequest } from '../src/services/assistant/contracts';

type TestWindow = Window & { __REDUX_STORE__: typeof reduxStore };
const fixture = fileURLToPath(new URL('./fixtures/midnight-stays.geojson', import.meta.url));
const execute = '/api/v1/tools/time-geography/execute';

async function openAssistant(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'AI Assistant' }).click();
}

async function upload(page: Page, alreadyOpen = false) {
  if (!alreadyOpen) await openAssistant(page);
  await page.getByRole('button', { name: 'Open data sources' }).click();
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.getByRole('button', { name: /GeoJSON File/ }).click();
  await page.locator('input[type=file]').first().setInputFiles(fixture);
  await expect(page.getByText(/Successfully uploaded 16 features/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByLabel('Analysis dataset')).toContainText('midnight-stays');
}

async function layerIds(page: Page) {
  return page.evaluate(() => (window as TestWindow).__REDUX_STORE__.getState().map.layers.map(l => l.id));
}

async function manualRun(page: Page) {
  await page.getByRole('button', { name: 'Analysis tools' }).click();
  await page.evaluate(() => {
    const store = (window as TestWindow).__REDUX_STORE__;
    const [source] = Object.values(store.getState().data.dataSources);
    store.dispatch({ type: 'workflow/selectTool', payload: 'time-geography' });
    store.dispatch({ type: 'workflow/setExecutionMode', payload: 'backend' });
    store.dispatch({ type: 'workflow/setSelectedDataSource', payload: { dataSourceId: source.id, data: source.data } });
    store.dispatch({ type: 'workflow/setFieldMapping', payload: { time: 'timestamp' } });
    store.dispatch({ type: 'workflow/setToolOptions', payload: {
      showAxes: true, show2D: true, timeBreaks: 'auto', userIdField: 'user_id', alignUserTime: false,
      visualizeStay: true, stayField: 'stay_label', timeWindow: 0.25, minStayMinutes: 5,
      stayDistanceThreshold: 100, includeLastStay: false,
    } });
    store.dispatch({ type: 'workflow/proceedToVisualization' });
  });
  await expect.poll(() => layerIds(page)).toHaveLength(5);
  await page.getByRole('button', { name: 'AI Assistant' }).click();
}

test('local presets and the manual wizard send identical requests, with isolated map groups and undo', async ({ page }) => {
  const sent: object[] = [];
  let plans = 0;
  page.on('request', r => {
    if (r.url().endsWith(execute) && r.method() === 'POST') sent.push(r.postDataJSON());
    if (r.url().endsWith('/assistant/plan')) plans++;
  });
  await page.route('**/assistant/capabilities*', r => r.fulfill({ json: { version: 1, enabled: false } }));
  await page.route('**/assistant/plan', route => route.abort());
  await upload(page);
  await manualRun(page);
  const manual = await layerIds(page);
  await page.getByRole('button', { name: 'Path + stays' }).click();
  const card = page.getByRole('region', { name: 'Review analysis' });
  await expect(card.getByLabel('Maximum gap (minutes)')).toHaveValue('15');
  await expect(card.getByLabel('Departure distance (meters)')).toBeHidden();
  expect(sent).toHaveLength(1);
  await card.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByText(/16 trajectory points · 3 stays/)).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatchObject({ options: { timeWindow: 900000, userIdField: 'user_id' }, sourceDatasetIds: [expect.any(String)] });
  expect(sent[1]).toEqual(sent[0]);
  await expect(page.getByText(/2 tracks · 16 trajectory points/)).toBeVisible();
  const combined = await layerIds(page);
  expect(combined).toHaveLength(10);
  expect(new Set(combined).size).toBe(10);
  await page.getByRole('button', { name: 'Undo last run' }).click();
  expect(await layerIds(page)).toEqual(manual);
  expect(plans).toBe(0);
});

test('reviewing a GPS plan applies departure distance and includes each track’s final stay', async ({ page }) => {
  await page.route('**/assistant/capabilities*', r => r.fulfill({ json: { version: 1, enabled: false } }));
  await upload(page);
  await page.getByRole('button', { name: 'Path + stays' }).click();
  const card = page.getByRole('region', { name: 'Review analysis' });
  await card.getByLabel('Stay label').selectOption('');
  const distance = card.getByLabel('Departure distance (meters)');
  await expect(distance).toHaveValue('100');
  await distance.fill('150');
  await card.getByLabel('Include last stay', { exact: true }).check();
  const result = page.waitForResponse(r => r.url().endsWith(execute));
  await card.getByRole('button', { name: 'Run analysis' }).click();
  expect((await result).request().postDataJSON().options).toMatchObject({
    stayField: '', stayDistanceThreshold: 150, includeLastStay: true, timeWindow: 900000,
  });
  await expect(page.getByText(/16 trajectory points · 5 stays/)).toBeVisible();
});

test('the selected model plan invokes trajectory, density and cube through the real GIS API', async ({ page }) => {
  const plans: AssistantRequest[] = [];
  const runs: { tool: string; options: Record<string, unknown> }[] = [];
  const availableTools = ['time-geography', 'stkde', 'space-time-cube'];
  await page.route('**/assistant/capabilities?tools=multi&prism=1', route => route.fulfill({ json: {
    version: 1, enabled: true, provider: 'test.local', model: 'fixture', target: 'test-target',
    requiresToken: false, availableTools,
  } }));
  await page.route('**/assistant/plan', async route => {
    const req: AssistantRequest = route.request().postDataJSON();
    const toolId = availableTools[plans.length];
    plans.push(req);
    const ref = (role: string) => req.datasets[0]?.fields.find(f => f.role === role)?.ref;
    const display = { userIdField: ref('trajectory_id'), showAxes: true, alignUserTime: false, timeBreaks: 'auto' };
    await route.fulfill({ json: {
      version: 1, requestId: req.requestId, kind: 'plan',
      action: {
        name: 'run_tool', toolId, datasetRef: 'd1', attributes: { time: ref('time') },
        options: toolId === 'time-geography'
          ? { ...display, show2D: false, visualizeStay: false, stayField: '', timeWindow: 0.25, minStayMinutes: 5 }
          : { ...display, cellSizeMeters: 150, timeSlices: 4, timeSliceMethod: 'equal_interval',
              sliceDurationHours: 24, groundProjection: false },
      },
    } });
  });
  page.on('request', request => {
    const match = new URL(request.url()).pathname.match(/\/tools\/([^/]+)\/execute$/);
    if (match && request.method() === 'POST') runs.push({ tool: match[1], options: request.postDataJSON().options });
  });
  await upload(page);
  async function prepare(question: string, heading: RegExp, index: number) {
    await page.getByLabel('Analysis question').fill(question);
    const button = page.getByRole('button', { name: 'Prepare plan' });
    await expect(button).toBeDisabled();
    await page.getByLabel(/Send this question/).check();
    await button.click();
    const review = page.getByRole('region', { name: 'Review analysis' });
    await expect(review.getByRole('heading', { name: heading })).toBeVisible();
    expect(plans[index].question).toBe(question);
    expect(plans[index].availableTools).toEqual(availableTools);
    expect(runs).toHaveLength(index);
    return review;
  }
  const trajectory = await prepare('visualize the data in 3d', /trajectory/i, 0);
  await trajectory.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByText(/2 tracks · 16 trajectory points/)).toBeVisible();
  const density = await prepare('Show smoothed hotspots over time', /kernel density/i, 1);
  await density.getByLabel('Time slices', { exact: true }).fill('3');
  await density.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByText(/cells across time slices/)).toBeVisible();
  const densityLayers = await layerIds(page);
  expect(densityLayers.some(id => id.startsWith('stkde-density-'))).toBe(true);
  const cube = await prepare('Switch to point counts in a space-time cube', /space-time cube/i, 2);
  await cube.getByRole('button', { name: 'Run analysis' }).click();
  await expect.poll(async () => (await layerIds(page)).some(id => id.startsWith('space-time-cube'))).toBe(true);
  expect(runs.map(run => run.tool)).toEqual(availableTools);
  expect(runs[1].options.nTimeSlices).toBe(3);
  expect(runs[2].options.timeSlices).toBe(4);
  await page.getByRole('button', { name: 'Undo last run' }).click();
  expect(await layerIds(page)).toEqual(densityLayers);
});

test('a prism plan uses local anchors and runs only after confirmation in Prism Explorer', async ({ page }) => {
  const anchors = [
    { lng: -79.38, lat: 43.65, timestamp: Date.UTC(2025, 0, 1, 10), alt: 0, label: 'Local start' },
    { lng: -79.379, lat: 43.65, timestamp: Date.UTC(2025, 0, 1, 10, 8), alt: 0, label: 'Local end' },
  ];
  const options = {
    speedMode: 'walking', customSpeed: 5, speedAdjustment: 'off', speedFactor: 0.7,
    minActivityMinutes: 2, timeSlices: 7,
  };
  const plans: AssistantRequest[] = [];
  const executions: unknown[] = [];
  await page.route('https://basemaps.cartocdn.com/gl/*/style.json', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }));
  await page.route('**/assistant/capabilities?tools=multi&prism=1', route => route.fulfill({ json: {
    version: 1, enabled: true, provider: 'test.local', model: 'fixture', target: 'test-target',
    requiresToken: false, availableTools: ['time-geography', 'stkde', 'space-time-cube', 'space-time-prism'],
  } }));
  await page.route('**/assistant/plan', async route => {
    const request: AssistantRequest = route.request().postDataJSON();
    plans.push(request);
    await route.fulfill({ json: {
      version: 1, requestId: request.requestId, kind: 'plan',
      action: { name: 'run_tool', toolId: 'space-time-prism', options },
    } });
  });
  const executePrism = '/api/v1/tools/space-time-prism/execute';
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith(executePrism)) executions.push(req.postDataJSON());
  });
  await openAssistant(page);
  await page.evaluate(pair => {
    const { dispatch } = (window as TestWindow).__REDUX_STORE__;
    pair.forEach(payload => dispatch({ type: 'map/pushAnchor', payload }));
  }, anchors);
  const question = '用步行模式生成时空棱柱，最短停留 2 分钟，分 7 个时间切片';
  await page.getByLabel('Analysis question').fill(question);
  await page.getByLabel(/Send this question/).check();
  await page.getByRole('button', { name: 'Prepare plan' }).click();
  const review = page.getByRole('region', { name: 'Review analysis' });
  await expect(review.getByRole('heading', { name: 'Space-Time Prism' })).toBeVisible();
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({ question, availableTools: ['space-time-prism'], datasets: [], previous: null });
  expect(JSON.stringify(plans[0])).not.toMatch(/Local start|Local end|79\.38|_anchor|timestamp/);
  expect(executions).toHaveLength(0);

  await review.getByRole('button', { name: 'Open Prism Explorer' }).click();
  const explorer = page.getByRole('complementary', { name: 'Prism Explorer' });
  await expect(explorer.getByRole('group', { name: 'Anchor A', exact: true })).toContainText('Local start');
  await expect(explorer.getByRole('group', { name: 'Anchor B', exact: true })).toContainText('Local end');
  await expect(explorer.getByLabel('Travel mode')).toHaveValue('walking');
  await expect(explorer.getByLabel('Min. activity (min)')).toHaveValue('2');
  await expect(explorer.getByLabel('Time slices', { exact: true })).toHaveValue('7');
  expect(executions).toHaveLength(0);

  const roads = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: { highway: 'residential' },
    geometry: { type: 'LineString', coordinates: anchors.map(({ lng, lat }) => [lng, lat]) },
  }] };
  await explorer.getByText('Road network and speed').click();
  await explorer.getByLabel('Road network GeoJSON').setInputFiles({
    name: 'roads.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(roads)),
  });
  await expect(explorer.getByText('roads.geojson', { exact: true })).toBeVisible();
  const executed = page.waitForResponse(reply => reply.url().endsWith(executePrism));
  await explorer.getByRole('button', { name: 'Start Building' }).click();
  expect((await executed).ok()).toBe(true);
  await expect(explorer.getByRole('region', { name: 'Prism result' })).toBeVisible();
  expect(executions).toEqual([expect.objectContaining({ options: expect.objectContaining({
    minActivityMinutes: 2, timeSlices: 7, speedMode: 'walking', _anchorA: anchors[0], _anchorB: anchors[1],
  }) })]);
});

test('consent, clarification, edited plan and follow-ups use the real GIS endpoint', async ({ page }) => {
  const plans: AssistantRequest[] = [];
  let runs = 0;
  page.on('request', r => { if (r.url().endsWith(execute) && r.method() === 'POST') runs++; });
  await page.route('**/assistant/capabilities?tools=multi&prism=1', r => r.fulfill({ json: {
    version: 1, enabled: true, provider: 'test.local', model: 'fixture', target: 'test-target',
    requiresToken: false, availableTools: ['time-geography'],
  } }));
  await page.route('**/assistant/plan', async r => {
    const req: AssistantRequest = r.request().postDataJSON();
    expect(r.request().headers()['x-assistant-target']).toBe('test-target');
    plans.push(req);
    const response = { version: 1, requestId: req.requestId };
    if (plans.length === 1) {
      await r.fulfill({ json: { ...response, kind: 'clarify', message: '请选择停留时长' } });
      return;
    }
    const ref = (role: string) => req.datasets[0]?.fields.find(f => f.role === role)?.ref;
    const action = req.previous ?? {
      name: 'run_tool', toolId: 'time-geography', datasetRef: 'd1', attributes: { time: ref('time') },
      options: { userIdField: ref('trajectory_id'), stayField: ref('stay_label'), showAxes: true, show2D: true,
        alignUserTime: false, visualizeStay: true, timeBreaks: 'auto', timeWindow: 0.25, minStayMinutes: 8 },
    };
    await r.fulfill({ json: { ...response, kind: 'plan', action: { ...action,
      options: { ...action.options, minStayMinutes: Number(req.question.match(/\d+/)?.[0]) } } } });
  });
  await upload(page);
  const ask = async (question: string) => {
    await page.getByLabel('Analysis question').fill(question);
    const button = page.getByRole('button', { name: 'Prepare plan' });
    await expect(button).toBeDisabled();
    await page.getByLabel(/Send this question/).check();
    await button.click();
  };
  await ask('画停留');
  await expect(page.getByText('请选择停留时长')).toBeVisible();
  await ask('按用户和标签识别至少8分钟的停留并画地面路径');
  const run = page.getByRole('button', { name: 'Run analysis', exact: true });
  await page.getByLabel('Minimum stay (minutes)').fill('5');
  expect(runs).toBe(0);
  expect(JSON.stringify(plans)).not.toMatch(/midnight-stays|Alice|Library|timestamp|user_id|-79\.3976|2025-01/);
  await run.click();
  await expect(page.getByText(/16 trajectory points · 3 stays/)).toBeVisible();
  await ask('改成10分钟');
  await expect(page.getByText('Minimum stay 5 min → 10 min')).toBeVisible();
  expect(plans[2].previous?.options).toMatchObject({ minStayMinutes: 5, show2D: true, timeWindow: 0.25 });
  await run.click();
  await expect(page.getByText(/16 trajectory points · 2 stays/)).toBeVisible();
  await expect(page.getByText(/2 tracks · 16 trajectory points/)).toBeVisible();
  const second = await layerIds(page);
  expect(second).toHaveLength(5);
  await ask('Change it to 20 minutes');
  await run.click();
  await expect(page.getByText(/16 trajectory points · 0 stays/)).toBeVisible();
  expect(await layerIds(page)).toHaveLength(4);
  await page.getByRole('button', { name: 'Undo last run' }).click();
  await expect(page.getByText(/16 trajectory points · 2 stays/)).toBeVisible();
  expect(await layerIds(page)).toEqual(second);
  expect(runs).toBe(3);
});

test('the personal key is remembered locally and planning still requires consent', async ({ page }) => {
  const key = 'sk-or-v1-' + 'a'.repeat(64);
  const model = 'example/tool-model:free';
  const submissions: { headers: Record<string, string>; body: string }[] = [];
  const leaked: string[] = [];
  page.on('request', req => {
    if (req.url().includes(key) || req.postData()?.includes(key) ||
      (!req.url().endsWith('/assistant/plan') && JSON.stringify(req.headers()).includes(key))) {
      leaked.push(new URL(req.url()).pathname);
    }
  });
  // The development Flask server handles capability discovery. Never send a paid request.
  await page.route('**/assistant/plan', async route => {
    const request = route.request();
    submissions.push({ headers: request.headers(), body: request.postData() ?? '' });
    await route.fulfill({ json: {
      version: 1, requestId: request.postDataJSON().requestId, kind: 'clarify', message: 'Which duration?',
    } });
  });
  await openAssistant(page);
  const input = page.getByLabel('OpenRouter API key', { exact: true });
  const modelInput = page.getByLabel('OpenRouter model ID', { exact: true });
  await expect(input).toHaveAttribute('type', 'password');
  await expect(modelInput).toHaveValue('google/gemini-3.1-flash-lite');
  await input.fill('sk-wrong-provider');
  await expect(page.getByText(/Check the OpenRouter key format/)).toBeVisible();
  await input.fill(key);
  await modelInput.fill('https://other.example');
  await expect(page.getByText(/provider\/model format/)).toBeVisible();
  await modelInput.fill(model);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await upload(page, true);
  await page.getByLabel('Analysis question').fill('Draw paths');
  const approve = page.getByLabel(/Send this question/);
  await expect(page.getByText(/example\/tool-model:free at openrouter.ai/)).toBeVisible();
  const prepare = page.getByRole('button', { name: 'Prepare plan' });
  await expect(prepare).toBeDisabled();
  await approve.check();
  await page.getByRole('button', { name: /AI configuration/ }).click();
  await modelInput.fill('example/adjusted');
  await expect(approve).not.toBeChecked();
  await approve.check();
  await page.getByRole('button', { name: 'Clear key' }).click();
  await expect(approve).toBeDisabled();
  await expect(approve).not.toBeChecked();
  await input.fill(key);
  await approve.check();
  expect(submissions).toHaveLength(0);
  await prepare.click();
  await expect(page.getByText('Which duration?')).toBeVisible();
  expect(submissions).toHaveLength(1);
  expect(submissions[0].headers['x-openrouter-key']).toBe(key);
  expect(submissions[0].headers['x-assistant-target']).toBe('openrouter:example/adjusted');
  expect(submissions[0].headers.authorization).toBeUndefined();
  expect(submissions[0].body).not.toContain(key);
  expect(leaked).toEqual([]);
  const stored = await page.evaluate(() => JSON.stringify([
    sessionStorage, (window as TestWindow).__REDUX_STORE__.getState(),
  ]));
  expect(stored).not.toContain(key);
  await page.getByRole('button', { name: 'Analysis tools' }).click();
  await page.getByRole('button', { name: 'AI Assistant' }).click();
  await expect(input).toHaveValue(key);
  await expect(prepare).toBeDisabled();
  await page.goto('/?assistant=openrouter');
  await expect(input).toHaveValue(key);
  await page.getByRole('button', { name: 'Clear key' }).click();
  await page.reload();
  await expect(input).toHaveValue('');
  expect(submissions).toHaveLength(1);
  await expect(prepare).toBeDisabled();
});

test('switching from the server to OpenRouter keeps the two credentials separate', async ({ page }) => {
  await page.route('**/assistant/capabilities*', route => {
    const personal = new URL(route.request().url()).searchParams.get('provider') === 'openrouter';
    return route.fulfill({ json: {
      version: 1, enabled: true, provider: personal ? 'openrouter.ai' : 'managed.example',
      model: 'example/tool-model', target: personal ? 'openrouter:example/tool-model' : 'managed',
      requiresToken: true, availableTools: ['time-geography'],
    } });
  });
  const headers: Record<string, string>[] = [];
  await page.route('**/assistant/plan', route => {
    headers.push(route.request().headers());
    return route.fulfill({ status: 401, json: { message: 'OpenRouter rejected the API key.' } });
  });
  await upload(page);
  const connection = page.getByRole('combobox', { name: 'Connection', exact: true });
  await expect(connection).toHaveValue('server');
  await page.getByRole('button', { name: 'OpenRouter key', exact: true }).click();
  await expect(connection).toHaveValue('personal');
  await expect(page.getByLabel('OpenRouter API key')).toBeFocused();
  const key = 'sk-or-v1-' + 'b'.repeat(64);
  await page.getByLabel('OpenRouter API key').fill(key);
  await page.getByLabel('Analysis question').fill('Show my route');
  await expect(page.getByLabel(/Send this question/)).toBeDisabled();
  await page.getByLabel('Assistant access token', { exact: true }).fill('panel-secret');
  await page.getByLabel(/Send this question/).check();
  await page.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(page.getByText('OpenRouter rejected the API key.')).toBeVisible();
  expect(headers[0]).toMatchObject({ 'x-openrouter-key': key, authorization: 'Bearer panel-secret' });
  await connection.selectOption('server');
  await expect(page.getByLabel('OpenRouter API key')).toBeDisabled();
  await expect(page.getByLabel('OpenRouter API key')).toHaveValue('');
  await page.getByLabel('Assistant access token', { exact: true }).fill('panel-secret');
  await page.getByLabel(/Send this question/).check();
  await page.getByRole('button', { name: 'Prepare plan' }).click();
  await expect.poll(() => headers.length).toBe(2);
  expect(headers[1]['x-openrouter-key']).toBeUndefined();
  expect(headers[1]['x-assistant-target']).toBe('managed');
  await connection.selectOption('personal');
  await expect(page.getByLabel('OpenRouter API key')).toHaveValue(key);
  await expect(page.getByLabel('Assistant access token', { exact: true })).toHaveValue('');
});

test('direct link, header and Settings focus the key before any upload', async ({ page }) => {
  await page.route('**/assistant/plan', route => route.abort());
  await page.goto('/?assistant=openrouter');
  const key = page.getByLabel('OpenRouter API key', { exact: true });
  await expect(key).toBeFocused();
  await expect(key).toBeEditable();
  await page.getByRole('button', { name: /AI configuration/ }).click();
  await expect(key).toBeHidden();
  await page.getByRole('button', { name: 'OpenRouter key', exact: true }).click();
  await expect(key).toBeFocused();
  await page.getByRole('button', { name: 'Analysis tools' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'OpenRouter API key', exact: true }).click();
  await expect(key).toBeFocused();
});

test('the OpenRouter shortcut, label and key input fit a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  const shortcut = page.getByRole('button', { name: 'OpenRouter key', exact: true });
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await shortcut.click();
  const key = page.getByLabel('OpenRouter API key', { exact: true });
  await expect(key).toBeFocused();
  await expect(page.getByText('OpenRouter API key', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(key).toBeInViewport({ ratio: 1 });
});

test('blocked key entry stays visible and explains how to restore it', async ({ page }) => {
  let reason = 'access_token_required';
  await page.route('**/assistant/capabilities*', route => route.fulfill({
    json: { version: 1, enabled: false, reason },
  }));
  await page.goto('/?assistant=openrouter');
  const key = page.getByLabel('OpenRouter API key', { exact: true });
  await expect(key).toBeVisible();
  await expect(key).toBeDisabled();
  await expect(page.getByText(/Remote access needs a server token/)).toBeFocused();
  reason = 'disabled';
  await page.getByRole('button', { name: 'Refresh model' }).click();
  await expect(page.getByText(/CGL_AI_ENABLED=personal/)).toBeVisible();
  await expect(key).toBeDisabled();
});

test('the loopback URL accepts keys even when a desktop WebView reports an insecure context', async ({ page, baseURL }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }));
  const local = new URL('/?assistant=openrouter', baseURL);
  local.hostname = '127.0.0.1';
  await page.goto(local.href);
  const key = page.getByLabel('OpenRouter API key', { exact: true });
  await expect(key).toBeFocused();
  await expect(key).toBeEditable();
});

test('a network address over HTTP keeps key entry disabled', async ({ page, baseURL }) => {
  const network = new URL('http://192.0.2.1');
  await page.route(`${network.origin}/**`, async route => {
    const original = new URL(route.request().url());
    const local = new URL(original.pathname + original.search, baseURL);
    await route.fulfill({ response: await route.fetch({ url: local.href }) });
  });
  await page.goto(new URL('/?assistant=openrouter', network).href);
  const key = page.getByLabel('OpenRouter API key', { exact: true });
  await expect(key).toBeVisible();
  await expect(key).toBeDisabled();
  await expect(page.getByText(/open the 127\.0\.0\.1 URL printed by/)).toBeVisible();
});

test('dynamic exposure requires local bindings and reports both passes of the Cube API', async ({ page }) => {
  const plans: AssistantRequest[] = [];
  const runs: { options: Record<string, unknown>; exposureSamples?: { values: number[] } }[] = [];
  await page.route('**/assistant/capabilities*', route => route.fulfill({ json: {
    version: 1, enabled: true, provider: 'test.local', model: 'fixture', target: 'test-target',
    requiresToken: false, availableTools: ['time-geography', 'stkde', 'space-time-cube'],
  } }));
  await page.route('**/assistant/plan', async route => {
    const req: AssistantRequest = route.request().postDataJSON();
    plans.push(req);
    const ref = (role: string) => req.datasets[0]?.fields.find(f => f.role === role)?.ref;
    await route.fulfill({ json: {
      version: 1, requestId: req.requestId, kind: 'plan',
      action: {
        name: 'run_tool', toolId: 'space-time-cube', datasetRef: 'd1', attributes: { time: ref('time') },
        options: {
          userIdField: ref('trajectory_id'), showAxes: false, alignUserTime: false, timeBreaks: 'auto',
          cellSizeMeters: 150, timeSlices: 4, timeSliceMethod: 'equal_interval',
          sliceDurationHours: 24, groundProjection: false, cubeMeasure: 'dynamic_exposure',
          gapHandling: 'strict', maxGapMinutes: 15, maxMatchMeters: 2000,
        },
      },
    } });
  });
  page.on('request', r => {
    if (r.url().endsWith('/space-time-cube/execute') && r.method() === 'POST') runs.push(r.postDataJSON());
  });
  await upload(page);
  await page.evaluate(() => {
    (window as TestWindow).__REDUX_STORE__.dispatch({ type: 'data/addDataSource', payload: {
      id: 'env', name: 'Local grid', featureCount: 24, createdAt: new Date().toISOString(),
      data: { type: 'FeatureCollection', features: Array.from({ length: 24 }, (_, hour) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [-79.39760, 43.66210] },
        properties: { hour, pm25_ug_m3: 12 },
      })) },
    } });
  });
  await page.getByLabel('Analysis dataset').selectOption({ index: 1 });
  await page.getByLabel('Analysis question').fill('Calculate air pollution exposure');
  await page.getByLabel(/Send this question/).check();
  await page.getByRole('button', { name: 'Prepare plan' }).click();
  const review = page.getByRole('region', { name: 'Review analysis' });
  const button = review.getByRole('button', { name: 'Run analysis' });
  await expect(button).toBeDisabled();
  await review.getByLabel('Environment dataset').selectOption('env');
  await expect(button).toBeDisabled();
  await review.getByLabel('Indicator').selectOption('pm25_ug_m3');
  await review.getByLabel('Threshold (optional)').fill('10');
  await button.click();
  const report = page.getByRole('region', { name: 'Dynamic exposure results' });
  await expect(report).toContainText('12 µg/m³');
  expect(plans).toHaveLength(1);
  expect(JSON.stringify(plans)).not.toMatch(/pm25_ug_m3|Local grid|coordinates/);
  expect(runs).toHaveLength(2);
  expect(runs[0].options).toMatchObject({ envField: 'pm25_ug_m3', exposureThreshold: 10 });
  expect(runs[0].exposureSamples).toBeUndefined();
  expect(runs[1].exposureSamples?.values).toContain(12);
});

test('keeps a single ID local to the reviewed run and restores it on edit', async ({ page }) => {
  await page.route('**/assistant/capabilities*', r => r.fulfill({ json: { version: 1, enabled: false } }));
  await upload(page);
  await page.getByRole('button', { name: 'Path + stays' }).click();
  const card = page.getByRole('region', { name: 'Review analysis' });
  await card.getByRole('radio', { name: 'One ID' }).check();
  await card.getByLabel('Person or trajectory ID').selectOption('Bob');
  const sent = page.waitForRequest(r => r.url().endsWith(execute) && r.method() === 'POST');
  await card.getByRole('button', { name: 'Run analysis' }).click();
  const body = (await sent).postDataJSON();
  expect(body.options).not.toHaveProperty('focusId');
  expect(body.data.features).toHaveLength(8);
  expect(body.data.features.every((f: GeoJSON.Feature) => f.properties?.user_id === 'Bob')).toBe(true);
  await expect(page.getByText('Selected ID · Bob')).toBeVisible();
  await page.getByRole('button', { name: 'Edit last settings' }).click();
  await expect(card.getByLabel('Person or trajectory ID')).toHaveValue('Bob');
});
