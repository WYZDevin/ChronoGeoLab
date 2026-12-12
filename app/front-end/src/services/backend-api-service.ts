/**
 * Thin HTTP client for the Flask backend.
 * Never throws on network errors — returns null/false instead.
 */

import type { AssistantRequest } from './assistant/contracts';
import type { ExposureSamples } from '@/interfaces/cube-exposure';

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

  async executeTool(
    toolId: string,
    data: any,
    options: Record<string, any>,
    attributes?: Record<string, any>,
    sourceDatasetIds?: string[],
    researchArea?: any,
    signal?: AbortSignal,
    exposureSamples?: ExposureSamples,
  ): Promise<any | null> {
    try {
      const res = await fetch(`${this._baseUrl}/api/v1/tools/${toolId}/execute`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' },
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
      return await res.json();
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'Network error' };
    }
  }
}

export const backendApiService = new BackendApiService();
