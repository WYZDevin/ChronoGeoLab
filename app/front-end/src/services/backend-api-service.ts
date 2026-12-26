/**
 * Thin HTTP client for the Flask backend.
 * Never throws on network errors — returns null/false instead.
 */

import type { AssistantRequest } from './assistant/contracts';
import type { PolygonReport } from './polygon-exposure';
import type { ExposureSamples } from '@/interfaces/cube-exposure';
import { isRoadBox, type RoadProgress } from '@/interfaces/prism';

/** A progress record may span chunks. Join the (potentially large) final JSON only once. */
async function readRoadStream(body: ReadableStream<Uint8Array>, update: (p: RoadProgress) => void) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const parts: string[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return { success: false, error: 'Road search interrupted. Retry to reuse cached roads.' };
      const lines = value.split('\n');
      for (let i = 0; i < lines.length - 1; i++) {
        parts.push(lines[i]);
        const line = parts.join('');
        parts.length = 0;
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        if ('success' in message) return message;
        const p = message.progress;
        if (!p || !['loading', 'checking', 'solving'].includes(p.phase)
          || !Number.isInteger(p.round) || p.round < 1 || !Number.isFinite(p.areaKm2) || p.areaKm2 < 0
          || !Array.isArray(p.boxes) || !p.boxes.every(isRoadBox)
          || (p.phase === 'loading' ? !isRoadBox(p.nextBox) : p.nextBox !== null)) {
          throw new Error('Invalid road search progress. Retry to reuse cached roads.');
        }
        update(p);
      }
      parts.push(lines[lines.length - 1]);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export interface BackendToolInfo {
  id: string;
  name: string;
  version: string;
  executionPolicy: string;
}

function isLoopbackHttp(url: URL) {
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

class BackendApiService {
  private _baseUrl: string;
  private _available = false;

  constructor() {
    this._baseUrl = ((import.meta.env.VITE_BACKEND_URL as string | undefined) ?? '').trim();
    // Strip trailing slash
    this._baseUrl = this._baseUrl.replace(/\/+$/, '');
  }

  get isAvailable(): boolean {
    return this._available;
  }

  set available(value: boolean) {
    this._available = value;
  }

  async checkHealth(): Promise<boolean> {
    try {
      const res = await fetch(`${this._baseUrl}/api/v1/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      this._available = res.ok;
      return this._available;
    } catch {
      this._available = false;
      return false;
    }
  }

  async fetchTools(): Promise<BackendToolInfo[] | null> {
    try {
      const res = await fetch(`${this._baseUrl}/api/v1/tools`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const json = await res.json();
      return (json.tools ?? []) as BackendToolInfo[];
    } catch {
      return null;
    }
  }

  // Check both ends of the browser-to-GIS connection before accepting a key.
  get assistantOrigin(): string | null {
    try {
      const page = new URL(window.location.href);
      const backend = new URL(this._baseUrl || '/', page);
      if (backend.username || backend.password) return null;
      const localPage = isLoopbackHttp(page);
      const localBackend = isLoopbackHttp(backend);
      // The desktop WebView and local browser can reach their loopback service directly.
      if (localPage && localBackend && window.self === window.top) return backend.origin;
      if (window.isSecureContext !== false
        && (localPage || page.protocol === 'https:')
        && (localBackend || backend.protocol === 'https:')) return backend.origin;
    } catch {
      return null;
    }
    return null;
  }

  async assistantCapabilities(personal = false): Promise<unknown> {
    try {
      const query = personal ? '?provider=openrouter&tools=multi&prism=1' : '?tools=multi&prism=1';
      const res = await fetch(`${this._baseUrl}/api/v1/assistant/capabilities${query}`, {
        signal: AbortSignal.timeout(5000), cache: 'no-store', redirect: 'error',
      });
      if (personal && res.status === 403) return { reason: 'origin' };
      if (personal && res.status === 404) return { reason: 'unsupported' };
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  }

  async desktopOpenRouterKey(session: string, key?: string): Promise<string | null> {
    try {
      const res = await fetch('/api/v1/desktop/openrouter-key', {
        method: key === undefined ? 'GET' : 'PUT',
        headers: {
          'X-Desktop-Session': session,
          ...(key === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: key === undefined ? undefined : JSON.stringify({ key }),
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      if (key !== undefined) return '';
      const data = await res.json();
      return typeof data?.key === 'string' ? data.key : null;
    } catch {
      return null;
    }
  }

  async desktopAnalysisPresets(session: string, preset?: { id: string }): Promise<unknown[] | null> {
    try {
      const url = '/api/v1/desktop/analysis-presets' + (preset ? '/' + encodeURIComponent(preset.id) : '');
      const response = await fetch(url, {
        method: preset ? 'PUT' : 'GET',
        headers: { 'X-Desktop-Session': session, ...(preset ? { 'Content-Type': 'application/json' } : {}) },
        body: preset ? JSON.stringify(preset) : undefined,
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return null;
      if (preset) return [];
      const records: unknown = await response.json();
      return Array.isArray(records) ? records : null;
    } catch {
      return null;
    }
  }

  async proposeAnalysis(body: AssistantRequest, target: string, token: string, signal: AbortSignal, openRouterKey = ''):
    Promise<{ data: unknown } | { error: string }> {
    if (openRouterKey && (!target.startsWith('openrouter:') || !this.assistantOrigin)) {
      return { error: 'OpenRouter key entry requires a local connection or a trusted HTTPS site.' };
    }
    try {
      const res = await fetch(`${this._baseUrl}/api/v1/assistant/plan`, {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
        headers: {
          'Content-Type': 'application/json', 'X-Assistant-Target': target,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(openRouterKey ? { 'X-OpenRouter-Key': openRouterKey } : {}),
        },
        body: JSON.stringify(body),
        redirect: 'error',
      });
      const data = await res.json();
      if (!res.ok) return { error: typeof data?.message === 'string' ? data.message : 'Planning failed.' };
      return { data };
    } catch {
      return { error: 'Could not reach the planning service. Try again or use a preset.' };
    }
  }

  async polygonExposure(body: Blob, signal: AbortSignal): Promise<PolygonReport | { error: string }> {
    try {
      const res = await fetch(`${this._baseUrl}/api/v1/exposure/polygons`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body, signal, cache: 'no-store', redirect: 'error',
      });
      if (res.status === 404) return { error: 'Update the GIS backend to use polygon exposure.' };
      if (res.status === 413) return { error: 'Data too large. Try a smaller area or fewer polygons.' };
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success !== true) {
        return { error: typeof data?.error === 'string' ? data.error : 'Polygon exposure failed. Check the GIS backend.' };
      }
      return data;
    } catch {
      return { error: 'Could not reach the GIS backend. Check the connection and retry.' };
    }
  }

  async executeTool(
    toolId: string,
    data: any,
    options: Record<string, any>,
    attributes?: Record<string, any>,
    sourceDatasetIds?: string[],
    researchArea?: any,
    signal?: AbortSignal,
    exposureSamples?: ExposureSamples,
    onRoadProgress?: (progress: RoadProgress) => void,
  ): Promise<any | null> {
    try {
      const res = await fetch(`${this._baseUrl}/api/v1/tools/${toolId}/execute`, {
        method: 'POST', signal,
        headers: {
          'Content-Type': 'application/json',
          ...(onRoadProgress ? { Accept: 'application/x-ndjson' } : {}),
        },
        body: JSON.stringify({
          data,
          options,
          attributes: attributes ?? {},
          sourceDatasetIds: sourceDatasetIds ?? [],
          ...(researchArea ? { researchArea } : {}),
          ...(exposureSamples ? { exposureSamples } : {}),
        }),
      });
      if (!res.ok) {
        const errorBody = await res.json().catch(() => null);
        return errorBody ?? { success: false, error: `HTTP ${res.status}` };
      }
      if (onRoadProgress && res.body && res.headers.get('Content-Type')?.includes('application/x-ndjson')) {
        return await readRoadStream(res.body, onRoadProgress);
      }
      return await res.json();
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'Network error' };
    }
  }
}

export const backendApiService = new BackendApiService();
