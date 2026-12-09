import { afterEach, expect, it, vi } from 'vitest';
import { backendApiService } from '../backend-api-service';
import { destination, discoverSettings, settingsIssue } from './configuration';
import type { AssistantRequest } from './contracts';

const key = 'sk-or-v1-' + '1'.repeat(64);
const model = 'example/tool-model:free';
const capabilities = {
  version: 1, enabled: true, provider: 'openrouter.ai', model,
  target: 'openrouter:' + model, requiresToken: false, availableTools: ['time-geography'],
};
const body: AssistantRequest = {
  version: 1, requestId: 'r1', question: 'Draw paths', previous: null,
  availableTools: ['time-geography'],
  datasets: [{ ref: 'd1', fields: [{ ref: 'f1', kind: 'datetime', role: 'time' }] }],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('accepts only a valid personal target advertised by the backend', async () => {
  const discover = vi.spyOn(backendApiService, 'assistantCapabilities');
  discover.mockResolvedValueOnce({ enabled: false }).mockResolvedValueOnce(capabilities);
  const settings = await discoverSettings();
  expect(settings.personal).toBe(true);
  expect(settingsIssue(settings)).toMatch(/key/);
  expect(settingsIssue({ ...settings, apiKey: key })).toBe('');
  expect(settingsIssue({ ...settings, apiKey: key, modelId: 'vendor/../model' })).toMatch(/model ID/);
  expect(destination({ ...settings, modelId: 'vendor/new-model' })?.target).toBe('openrouter:vendor/new-model');
  discover.mockResolvedValue({ ...capabilities, target: 'legacy-server' });
  const legacy = await discoverSettings();
  expect(legacy.personal).toBe(false);
  expect(legacy.openRouter).toBeUndefined();
  expect(destination(legacy)?.target).toBe('legacy-server');
});

it('refuses to send a personal key to a managed target', async () => {
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', send);
  const signal = new AbortController().signal;
  const managed = await backendApiService.proposeAnalysis(body, 'managed', '', signal, key);
  expect(managed).toHaveProperty('error');
  expect(send).not.toHaveBeenCalled();
});

it('accepts a local WebView even if its secure-context flag is false', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('isSecureContext', false);
  const result = await backendApiService.proposeAnalysis(
    body, capabilities.target, '', new AbortController().signal, key,
  );
  expect(result).toEqual({ data: {} });
  expect(send).toHaveBeenCalledOnce();
});

it('keeps credentials out of the request body and rejects redirects', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', send);
  await backendApiService.proposeAnalysis(body, capabilities.target, 'panel', new AbortController().signal, key);
  const [url, init] = send.mock.calls[0];
  expect(String(url)).toMatch(/\/api\/v1\/assistant\/plan$/);
  expect(init?.redirect).toBe('error');
  expect(init?.body).toEqual(JSON.stringify(body));
  expect(init?.headers).toMatchObject({
    'X-OpenRouter-Key': key, 'X-Assistant-Target': capabilities.target, Authorization: 'Bearer panel',
  });
});
