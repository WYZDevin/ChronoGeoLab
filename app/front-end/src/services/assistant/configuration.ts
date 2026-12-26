import { backendApiService } from '../backend-api-service';
import { capabilitiesSchema, type Capabilities } from './contracts';
import { isOpenRouterKey, readOpenRouterKey } from './key-storage';

// Keep credentials out of Redux, projects and chat context.
export interface AssistantSettings {
  server?: Capabilities;
  openRouter?: Capabilities;
  openRouterIssue?: string;
  personal: boolean;
  modelId: string;
  apiKey: string;
  keyReadFailed?: boolean;
  accessToken: string;
}

function unavailableReason(response: unknown): string {
  if (!response) return 'Could not reach the GIS backend. Start the backend and click Refresh model.';
  const reason = typeof response === 'object' && 'reason' in response ? response.reason : undefined;
  switch (reason) {
    case 'access_token_required':
      return 'Remote access needs a server token. Open the app on localhost or configure CGL_AI_ACCESS_TOKEN on the GIS backend.';
    case 'disabled':
      return 'The GIS backend has disabled AI. Set CGL_AI_ENABLED=personal and restart the backend.';
    case 'origin':
      return 'This site is blocked by the GIS backend. Check CGL_AI_ORIGINS or open the app on localhost.';
    default:
      return 'This backend does not offer personal OpenRouter keys. Check that it is up to date and AI is enabled.';
  }
}

export async function discoverSettings(): Promise<AssistantSettings> {
  const [configured, personal, saved] = await Promise.all([
    backendApiService.assistantCapabilities(),
    backendApiService.assistantCapabilities(true),
    backendApiService.assistantOrigin
      ? readOpenRouterKey().catch(() => null)
      : Promise.resolve(''),
  ]);
  const server = capabilitiesSchema.safeParse(configured).data;
  const candidate = capabilitiesSchema.safeParse(personal).data;
  // Older servers can ignore the provider query and return their usual destination.
  const openRouter = candidate?.provider === 'openrouter.ai' && candidate.target === 'openrouter:' + candidate.model
    ? candidate : undefined;
  return {
    server, openRouter, personal: !!openRouter && (!server || !!saved),
    openRouterIssue: openRouter ? undefined : unavailableReason(personal),
    modelId: openRouter?.model ?? '', apiKey: saved ?? '', keyReadFailed: saved === null, accessToken: '',
  };
}

export function keyEntryIssue(settings: AssistantSettings): string | undefined {
  if (!backendApiService.assistantOrigin) {
    return 'Key entry is unavailable at this address. For local development, open the 127.0.0.1 URL printed by ./dev.sh. The desktop app connects locally when you launch it. Access from another machine needs HTTPS or a port forwarded to localhost.';
  }
  return settings.openRouterIssue;
}

export function destination(settings: AssistantSettings) {
  if (!settings.personal) return settings.server;
  const model = settings.modelId.trim();
  return settings.openRouter && { ...settings.openRouter, model, target: 'openrouter:' + model };
}

export function settingsIssue(settings: AssistantSettings): string {
  const model = destination(settings);
  if (!model) return 'Model access is disabled or unavailable. Local presets still work with the GIS backend.';
  if (settings.personal) {
    const blocked = keyEntryIssue(settings);
    if (blocked) return blocked;
    if (!settings.apiKey.trim()) return 'Enter your OpenRouter API key to prepare a plan.';
    if (!isOpenRouterKey(settings.apiKey.trim())) return 'Check the OpenRouter key format. Paste the full key starting with sk-or-v1-.';
    if (model.model.length > 160 || model.model.includes('..') ||
        !/^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*(:[\w-]+)*$/i.test(model.model)) {
      return 'Enter a model ID in provider/model format.';
    }
  }
  if (model.requiresToken && !settings.accessToken.trim()) return 'Enter the separate assistant access token from your server administrator.';
  return '';
}
